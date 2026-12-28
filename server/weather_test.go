package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestWindAndSnow(t *testing.T) {
	for _, tc := range []struct {
		name, fields string
		valid        bool
	}{
		{"north wind", `,"wind_speed_10m":3.37,"wind_direction_10m":0,"snow_depth":0.07`, true},
		{"missing", "", false},
		{"invalid", `,"wind_speed_10m":-1,"wind_direction_10m":361,"snow_depth":-1`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				fmt.Fprintf(w, `{"current":{"time":1800000000,"temperature_2m":-3,"weather_code":73,"cloud_cover":80%s}}`, tc.fields)
			}))
			defer upstream.Close()
			c := weatherCache{url: upstream.URL}
			w, _ := c.get(time.Unix(1800000000, 0))
			if w == nil {
				t.Fatal("missing core observation")
			}
			if tc.valid {
				if w.WindSpeed == nil || *w.WindSpeed != 3.37 || w.WindDirection == nil || *w.WindDirection != 0 || w.SnowDepth == nil || *w.SnowDepth != 0.07 {
					t.Fatal("lost wind or snow measurement")
				}
			} else if w.WindSpeed != nil || w.WindDirection != nil || w.SnowDepth != nil {
				t.Fatal("unexpected wind or snow measurement")
			}
		})
	}
}

func TestWeatherRefresh(t *testing.T) {
	var calls atomic.Int32
	now := time.Unix(1800000000, 0)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch calls.Add(1) {
		case 1:
			fmt.Fprintf(w, `{"current":{"time":%d,"temperature_2m":0,"weather_code":0,"cloud_cover":0}}`, now.Unix())
		case 2:
			fmt.Fprintf(w, `{"current":{"time":%d}}`, now.Unix()+900)
		case 3:
			fmt.Fprintf(w, `{"current":{"time":%d,"temperature_2m":3,"weather_code":20,"cloud_cover":50}}`, now.Unix()+960)
		default:
			w.WriteHeader(503)
		}
	}))
	defer upstream.Close()
	c := weatherCache{url: upstream.URL}
	var group sync.WaitGroup
	for range 12 {
		group.Go(func() {
			if w, refresh := c.get(now); !refresh.Equal(now.Add(15*time.Minute)) || w == nil || *w.Temperature != 0 {
				t.Error("missing weather")
			}
		})
	}
	group.Wait()
	if calls.Load() != 1 {
		t.Fatal("concurrent refreshes")
	}
	for _, d := range []time.Duration{15 * time.Minute, 15*time.Minute + 30*time.Second} {
		if w, refresh := c.get(now.Add(d)); !refresh.Equal(now.Add(16*time.Minute)) || w == nil || w.Time != now.Unix() {
			t.Fatal("lost cached observation")
		}
	}
	if calls.Load() != 2 {
		t.Fatal("missing refresh or retry delay")
	}
	if w, _ := c.get(now.Add(16 * time.Minute)); w == nil || *w.Code != 0 {
		t.Fatal("unknown weather code displaced cached observation")
	}
	if w, _ := c.get(now.Add(time.Hour)); w != nil {
		t.Fatal("served expired weather")
	}
}

func TestCampusAtmosphere(t *testing.T) {
	now := time.Unix(1800000000, 0)
	for _, tc := range []struct {
		name, air string
		valid     bool
	}{
		{"fresh", `{"current":{"time":1799998200,"pm2_5":12,"aerosol_optical_depth":0.12,"dust":0}}`, true},
		{"expired", `{"current":{"time":1799992800,"pm2_5":140}}`, false},
		{"unavailable", "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var airCalls atomic.Int32
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/air" {
					airCalls.Add(1)
					if tc.air == "" {
						w.WriteHeader(503)
						return
					}
					fmt.Fprint(w, tc.air)
					return
				}
				fmt.Fprint(w, `{"current":{"time":1800000000,"interval":900,"temperature_2m":0,"weather_code":61,"cloud_cover":82,"cloud_cover_low":55,"wind_gusts_10m":12,"rain":0.45,"snowfall":0.1,"visibility":1350,"direct_normal_irradiance_instant":0},"daily":{"moon_phase":[0.7]},"hourly":{"time":[1799992800,1799996400,1800000000],"temperature_2m":[-3,null,0]}}`)
			}))
			defer upstream.Close()
			c := weatherCache{url: upstream.URL, airURL: upstream.URL + "/air"}
			var group sync.WaitGroup
			for range 4 {
				group.Go(func() {
					w, _ := c.get(now)
					if w == nil || w.Interval != 900 || w.Rain == nil || *w.Rain != 0.45 || w.Snowfall == nil || *w.Snowfall != 0.1 ||
						w.DirectNormalIrradianceInstant == nil || *w.DirectNormalIrradianceInstant != 0 || w.Daily == nil || len(w.Daily.Phase) != 1 || w.Daily.Phase[0] == nil || *w.Daily.Phase[0] != 0.7 {
						t.Error("missing weather or lunar phase")
						return
					}
					if w.Hourly == nil || len(w.Hourly.Time) != 3 || len(w.Hourly.Values) != 3 ||
						w.Hourly.Time[2] != now.Unix() || w.Hourly.Values[1] != nil || w.Hourly.Values[2] == nil || *w.Hourly.Values[2] != 0 {
						t.Error("lost hourly temperature alignment or zero reading")
					}
					if (w.Air != nil) != tc.valid || tc.valid && (w.Air.PM == nil || *w.Air.PM != 12) {
						t.Error("incorrect air quality")
					}
				})
			}
			group.Wait()
			if airCalls.Load() != 1 {
				t.Error("concurrent air refreshes")
			}
		})
	}
}
