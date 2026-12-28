package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sync"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

//go:embed campuses.json
var campusLocations []byte

type location struct{ Latitude, Longitude float64 }

//go:embed weather-fields.json
var weatherFields []byte

type airQuality struct {
	Time    int64    `json:"time"`
	PM      *float64 `json:"pm2_5,omitempty"`
	Aerosol *float64 `json:"aerosol_optical_depth,omitempty"`
	Dust    *float64 `json:"dust,omitempty"`
}

type astronomy struct {
	Sunrise []*int64   `json:"sunrise"`
	Sunset  []*int64   `json:"sunset"`
	Phase   []*float64 `json:"moon_phase"`
}

type temperatures struct {
	Time   []int64    `json:"time"`
	Values []*float64 `json:"temperature_2m"`
}

type conditions struct {
	Hourly *temperatures `json:"hourly,omitempty"`

	Interval                      int         `json:"interval,omitempty"`
	WindGusts10m                  *float64    `json:"wind_gusts_10m,omitempty"`
	Visibility                    *float64    `json:"visibility,omitempty"`
	RelativeHumidity2m            *float64    `json:"relative_humidity_2m,omitempty"`
	DewPoint2m                    *float64    `json:"dew_point_2m,omitempty"`
	WetBulbTemperature2m          *float64    `json:"wet_bulb_temperature_2m,omitempty"`
	CloudCoverLow                 *float64    `json:"cloud_cover_low,omitempty"`
	CloudCoverMid                 *float64    `json:"cloud_cover_mid,omitempty"`
	CloudCoverHigh                *float64    `json:"cloud_cover_high,omitempty"`
	WindSpeed80m                  *float64    `json:"wind_speed_80m,omitempty"`
	WindDirection80m              *float64    `json:"wind_direction_80m,omitempty"`
	WindSpeed120m                 *float64    `json:"wind_speed_120m,omitempty"`
	WindDirection120m             *float64    `json:"wind_direction_120m,omitempty"`
	WindSpeed180m                 *float64    `json:"wind_speed_180m,omitempty"`
	WindDirection180m             *float64    `json:"wind_direction_180m,omitempty"`
	Precipitation                 *float64    `json:"precipitation,omitempty"`
	Rain                          *float64    `json:"rain,omitempty"`
	Showers                       *float64    `json:"showers,omitempty"`
	Snowfall                      *float64    `json:"snowfall,omitempty"`
	SoilMoisture0To1cm            *float64    `json:"soil_moisture_0_to_1cm,omitempty"`
	SoilTemperature0cm            *float64    `json:"soil_temperature_0cm,omitempty"`
	DirectNormalIrradianceInstant *float64    `json:"direct_normal_irradiance_instant,omitempty"`
	DiffuseRadiationInstant       *float64    `json:"diffuse_radiation_instant,omitempty"`
	ShortwaveRadiationInstant     *float64    `json:"shortwave_radiation_instant,omitempty"`
	Cape                          *float64    `json:"cape,omitempty"`
	BoundaryLayerHeight           *float64    `json:"boundary_layer_height,omitempty"`
	Air                           *airQuality `json:"air,omitempty"`
	Daily                         *astronomy  `json:"daily,omitempty"`
	Time                          int64       `json:"time"`
	Temperature                   *float64    `json:"temperature_2m"`
	Code                          *int        `json:"weather_code"`
	Cloud                         *int        `json:"cloud_cover"`
	WindSpeed                     *float64    `json:"wind_speed_10m,omitempty"`
	WindDirection                 *float64    `json:"wind_direction_10m,omitempty"`
	SnowDepth                     *float64    `json:"snow_depth,omitempty"`
}

type weatherCache struct {
	mu          sync.Mutex
	url, airURL string
	current     *conditions
	retry       time.Time
}

// Open-Meteo's WMO interpretation codes, also labeled in src/weather.ts.
func validWeatherCode(code int) bool {
	switch code {
	case 0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67,
		71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99:
		return true
	}
	return false
}

func readForecast(url string, timeout time.Duration, dst any) bool {
	client := http.Client{Timeout: timeout}
	res, err := client.Get(url)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	return res.StatusCode == http.StatusOK && json.NewDecoder(io.LimitReader(res.Body, 16384)).Decode(dst) == nil
}

func (c *weatherCache) fetch() *conditions {
	var data struct {
		Current conditions
		Daily   *astronomy
		Hourly  *temperatures
	}
	var air struct{ Current *airQuality }
	var group sync.WaitGroup
	if c.airURL != "" {
		group.Go(func() {
			if !readForecast(c.airURL, 2500*time.Millisecond, &air) {
				air.Current = nil
			}
		})
	}
	ok := readForecast(c.url, 6*time.Second, &data)
	group.Wait()
	if !ok {
		return nil
	}
	w := &data.Current
	if w.Time <= 0 || w.Temperature == nil || w.Code == nil || !validWeatherCode(*w.Code) ||
		w.Cloud == nil || *w.Cloud < 0 || *w.Cloud > 100 {
		return nil
	}
	if w.WindSpeed != nil && *w.WindSpeed < 0 {
		w.WindSpeed = nil
	}
	if w.WindDirection != nil && (*w.WindDirection < 0 || *w.WindDirection > 360) {
		w.WindDirection = nil
	}
	if w.SnowDepth != nil && *w.SnowDepth < 0 {
		w.SnowDepth = nil
	}
	w.Daily = data.Daily
	w.Hourly = data.Hourly
	if a := air.Current; a != nil && a.Time >= w.Time-3600 && a.Time <= w.Time+900 {
		w.Air = a
	}
	return w
}

func (c *weatherCache) get(now time.Time) (*conditions, time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !now.Before(c.retry) {
		c.retry = now.Add(time.Minute)
		if w := c.fetch(); w != nil && w.Time <= now.Unix()+900 && w.Time > now.Unix()-3600 {
			c.current = w
			c.retry = now.Add(15 * time.Minute)
		}
	}
	if c.current == nil || c.current.Time <= now.Unix()-3600 {
		return nil, c.retry
	}
	return c.current, c.retry
}

func (c *weatherCache) serve(r *core.RequestEvent) error {
	r.Response.Header().Set("Cache-Control", "no-store")
	current, refresh := c.get(time.Now())
	if current == nil {
		return r.JSON(http.StatusServiceUnavailable, nil)
	}
	return r.JSON(http.StatusOK, map[string]any{"current": current, "refreshAt": refresh.UnixMilli()})
}

func newWeather(loc location) *weatherCache {
	var fields struct{ Current, Daily, Air, History string }
	if err := json.Unmarshal(weatherFields, &fields); err != nil {
		panic(err)
	}
	query := fmt.Sprintf("?latitude=%g&longitude=%g&timeformat=unixtime&current=", loc.Latitude, loc.Longitude)
	return &weatherCache{
		url:    "https://api.open-meteo.com/v1/forecast" + query + fields.Current + "&wind_speed_unit=ms&timezone=Asia/Shanghai&forecast_days=1&daily=" + fields.Daily + "&" + fields.History,
		airURL: "https://air-quality-api.open-meteo.com/v1/air-quality" + query + fields.Air,
	}
}
