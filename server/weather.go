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

type conditions struct {
	Time          int64    `json:"time"`
	Temperature   *float64 `json:"temperature_2m"`
	Code          *int     `json:"weather_code"`
	Cloud         *int     `json:"cloud_cover"`
	WindSpeed     *float64 `json:"wind_speed_10m,omitempty"`
	WindDirection *float64 `json:"wind_direction_10m,omitempty"`
	SnowDepth     *float64 `json:"snow_depth,omitempty"`
}

type weatherCache struct {
	mu      sync.Mutex
	url     string
	current *conditions
	retry   time.Time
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

func (c *weatherCache) fetch() *conditions {
	client := http.Client{Timeout: 6 * time.Second}
	res, err := client.Get(c.url)
	if err != nil {
		return nil
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil
	}
	var data struct{ Current conditions }
	if json.NewDecoder(io.LimitReader(res.Body, 16384)).Decode(&data) != nil {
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
	return &weatherCache{url: fmt.Sprintf("https://api.open-meteo.com/v1/forecast?latitude=%g&longitude=%g&current=temperature_2m,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,snow_depth&wind_speed_unit=ms&timeformat=unixtime", loc.Latitude, loc.Longitude)}
}
