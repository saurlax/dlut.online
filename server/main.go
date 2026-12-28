package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"

	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
)

func guestKey(dir string) ([]byte, error) {
	path := filepath.Join(dir, "guest.key")
	key, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		key = make([]byte, 32)
		rand.Read(key)
		err = os.WriteFile(path, key, 0600)
	}
	if err != nil {
		return nil, err
	}
	if len(key) != 32 {
		return nil, fmt.Errorf("invalid guest key size")
	}
	return key, nil
}

func guestNumber(key []byte, ip string) uint32 {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(ip))
	return binary.BigEndian.Uint32(mac.Sum(nil)) % 1000000
}

func main() {
	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: ".local/pb_data_3d"})
	dist := app.RootCmd.PersistentFlags().String("dist", "dist", "Directory containing the built game")
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		e.InstallerFunc = nil
		key, err := guestKey(app.DataDir())
		if err != nil {
			return err
		}
		rooms := map[string]*room{}
		var locations map[string]location
		if err := json.Unmarshal(campusLocations, &locations); err != nil {
			return err
		}
		for id, loc := range locations {
			e.Router.GET("/api/game/"+id+"/weather", newWeather(loc).serve)
			grid, err := loadGrid(filepath.Join(*dist, "campuses", id, "stream", "index.json"))
			if err != nil {
				return err
			}
			rooms[id] = &room{grid: grid, members: make(map[*client]bool)}
		}
		e.Router.GET("/api/game/{campus}", func(r *core.RequestEvent) error {
			room := rooms[r.Request.PathValue("campus")]
			if room == nil {
				return r.NotFoundError("Unknown campus", nil)
			}
			return room.connect(r, guestNumber(key, r.RealIP()))
		})
		static := apis.Static(os.DirFS(*dist), false)
		e.Router.GET("/{path...}", func(r *core.RequestEvent) error {
			if filepath.Base(r.Request.URL.Path) == "index.json" {
				r.Response.Header().Set("X-DLUT-Multiplayer", "1")
				r.Response.Header().Set("Cache-Control", "no-store")
			}
			return static(r)
		})
		return e.Next()
	})
	if err := app.Start(); err != nil {
		log.Fatal(err)
	}
}
