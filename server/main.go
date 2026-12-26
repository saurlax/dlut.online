package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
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
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		e.InstallerFunc = nil
		key, err := guestKey(app.DataDir())
		if err != nil {
			return err
		}
		rooms := map[string]*room{}
		for _, id := range []string{"eda", "lingshui", "panjin"} {
			grid, err := loadGrid("dist/campuses/" + id + "/stream/index.json")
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
		e.Router.GET("/{path...}", apis.Static(os.DirFS("dist"), false))
		return e.Next()
	})
	if err := app.Start(); err != nil {
		log.Fatal(err)
	}
}
