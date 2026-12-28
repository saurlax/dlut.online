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

func TestWeatherRefresh(t *testing.T) {
	var calls atomic.Int32
	now := time.Unix(1800000000, 0)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch calls.Add(1) {
		case 1:
			fmt.Fprintf(w, `{"current":{"time":%d,"temperature_2m":0,"weather_code":0,"cloud_cover":0}}`, now.Unix())
		case 2:
			fmt.Fprintf(w, `{"current":{"time":%d}}`, now.Unix()+900)
		default:
			w.WriteHeader(503)
		}
	}))
	defer upstream.Close()
	c := weatherCache{url: upstream.URL}
	var group sync.WaitGroup
	for range 12 {
		group.Go(func() {
			if w := c.get(now); w == nil || *w.Temperature != 0 {
				t.Error("missing weather")
			}
		})
	}
	group.Wait()
	if calls.Load() != 1 {
		t.Fatal("concurrent refreshes")
	}
	for _, d := range []time.Duration{15 * time.Minute, 15*time.Minute + 30*time.Second} {
		if w := c.get(now.Add(d)); w == nil || w.Time != now.Unix() {
			t.Fatal("lost cached observation")
		}
	}
	if calls.Load() != 2 {
		t.Fatal("missing refresh or retry delay")
	}
	if c.get(now.Add(time.Hour)) != nil {
		t.Fatal("served expired weather")
	}
}
