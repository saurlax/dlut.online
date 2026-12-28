package main

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"sync"
	"time"
)

type terrace struct {
	X, Z   [4]float64
	Height float64
}

func ramp(value float64, axis [4]float64) float64 {
	return max(0, min(1, (value-axis[0])/(axis[1]-axis[0]), (axis[3]-value)/(axis[3]-axis[2])))
}

type grid struct {
	terraces      []terrace
	Width, Height int
	Spawn         [2]float64
	blocked       []bool
	floors        [][9]float64
	mesh          collisionMesh
}

func loadGrid(path string) (grid, error) {
	var g grid
	data, err := os.ReadFile(path)
	if err != nil {
		return g, err
	}
	var index struct {
		Width, Height int
		Spawn         [2]float64
		Blocked       []int
		Floors        [][9]float64
		Collision     []triangle
		Terraces      []terrace
	}
	if err = json.Unmarshal(data, &index); err != nil {
		return g, err
	}
	g = grid{
		Width: index.Width, Height: index.Height, Spawn: index.Spawn,
		blocked: make([]bool, index.Width*index.Height), floors: index.Floors,
		terraces: index.Terraces,
		mesh:     indexMesh(index.Collision, index.Width, index.Height),
	}
	for i := 0; i < len(index.Blocked); i += 2 {
		for j := index.Blocked[i]; j < index.Blocked[i+1]; j++ {
			g.blocked[j] = true
		}
	}
	if _, ok := g.floor(g.Spawn[0], g.Spawn[1], 0); !ok {
		return g, fmt.Errorf("invalid spawn in %s", path)
	}
	return g, nil
}

func (g grid) open(x, z float64) bool {
	return x >= 0 && z >= 0 && x < float64(g.Width) && z < float64(g.Height) && !g.blocked[int(z)*g.Width+int(x)]
}

// Keep step height, headroom and movement subdivision in sync with walking.ts.
func (g grid) floor(x, z, y float64) (float64, bool) {
	if x < 0 || z < 0 || x >= float64(g.Width) || z >= float64(g.Height) {
		return 0, false
	}
	foot, ceiling := math.Inf(-1), math.Inf(1)
	if g.open(x, z) {
		foot = 0
	}
	for _, f := range g.floors {
		ax, az, ay, bx, bz, by, cx, cz, cy := f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7], f[8]
		if x < min(ax, bx, cx) || x > max(ax, bx, cx) || z < min(az, bz, cz) || z > max(az, bz, cz) {
			continue
		}
		det := (bx-ax)*(cz-az) - (cx-ax)*(bz-az)
		u := ((x-ax)*(cz-az) - (z-az)*(cx-ax)) / det
		v := ((z-az)*(bx-ax) - (x-ax)*(bz-az)) / det
		if u < -1e-7 || v < -1e-7 || u+v > 1.0000001 {
			continue
		}
		h := ay + u*(by-ay) + v*(cy-ay)
		if h <= y+.32 {
			foot = max(foot, h)
		} else {
			ceiling = min(ceiling, h)
		}
	}
	var elevation float64
	for _, t := range g.terraces {
		elevation = max(elevation, t.Height*ramp(x, t.X)*ramp(z, t.Z))
	}
	return foot, foot >= y-.32 && foot <= y+.32 && ceiling-foot >= 1.95 && !g.mesh.hits(x, z, foot+elevation)
}

type player struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	X        float64 `json:"x"`
	Y        float64 `json:"y"`
	Z        float64 `json:"z"`
	Yaw      float64 `json:"yaw"`
	Ack      uint64  `json:"ack"`
	Revision int     `json:"revision"`
}

type room struct {
	sync.Mutex
	grid    grid
	members map[*client]bool
}

func (r *room) join(c *client, number uint32) {
	r.Lock()
	defer r.Unlock()
	used := map[string]bool{}
	for other := range r.members {
		used[other.Name] = true
	}
	for {
		c.Name = fmt.Sprintf("游客%06d", number)
		if !used[c.Name] {
			break
		}
		number = (number + 1) % 1000000
	}
	c.X, c.Z = r.grid.Spawn[0], r.grid.Spawn[1]
	// Spread simultaneous arrivals so the camera is outside other avatars.
	for i := 0; i < 128; i++ {
		d := math.Sqrt(float64(i)) * 1.6
		x, z := c.X+math.Cos(float64(i)*2.4)*d, c.Z+math.Sin(float64(i)*2.4)*d
		y, ok := r.grid.floor(x, z, 0)
		if !ok {
			continue
		}
		free := true
		for p := range r.members {
			if math.Hypot(x-p.X, z-p.Z) < 1.3 {
				free = false
				break
			}
		}
		if free {
			c.X, c.Z, c.Y = x, z, y
			break
		}
	}
	r.members[c] = true
}

func (r *room) input(c *client, m command, now time.Time) {
	r.Lock()
	defer r.Unlock()
	if m.Seq <= c.Ack {
		return
	}
	c.Ack = m.Seq
	if m.Type == "teleport" {
		y, ok := r.grid.floor(m.X, m.Z, m.Y)
		if now.Before(c.nextTeleport) || !ok {
			c.queue(packet{Type: "error", Text: "请稍后选择可通行的地点"})
			return
		}
		c.nextTeleport = now.Add(time.Second)
		c.X, c.Y, c.Z = m.X, y, m.Z
		c.landsAt = time.Time{}
		c.Revision++
		c.credit = 0
		c.lastMove = now
		return
	}
	if m.Revision != c.Revision || m.MS <= 0 || m.MS > 100 || math.Abs(m.Yaw) > math.Pi*2 {
		return
	}
	if m.Jump && !now.Before(c.landsAt) {
		c.landsAt = now.Add(700 * time.Millisecond)
	}
	c.Yaw = m.Yaw
	if m.X == 0 && m.Z == 0 {
		return
	}
	c.credit = min(0.25, c.credit+now.Sub(c.lastMove).Seconds())
	c.lastMove = now
	dt := min(m.MS/1000, c.credit)
	c.credit -= dt
	speed := 3.6
	if m.Run {
		speed = 6.5
	}
	steps := 1
	if len(r.grid.floors) > 0 {
		steps = max(1, int(math.Ceil(dt*speed/.15)))
	}
	scale := dt * speed / max(1, math.Hypot(m.X, m.Z)) / float64(steps)
	for i := 0; i < steps; i++ {
		x, z := c.X+m.X*scale, c.Z+m.Z*scale
		if y, ok := r.grid.floor(x, c.Z, c.Y); ok {
			c.X, c.Y = x, y
		}
		if y, ok := r.grid.floor(c.X, z, c.Y); ok {
			c.Z, c.Y = z, y
		}
	}
}

type playerState struct {
	player
	JumpMS int64 `json:"jumpMs,omitempty"`
}

func (c *client) state(now time.Time) playerState {
	return playerState{c.player, max(0, c.landsAt.Sub(now).Milliseconds())}
}

func (r *room) snapshot(c *client, tick uint64) packet {
	r.Lock()
	defer r.Unlock()
	now := time.Now()
	state := packet{Type: "state", Tick: tick, Players: []playerState{c.state(now)}}
	for p := range r.members {
		if p != c && math.Hypot(p.X-c.X, p.Z-c.Z) <= 120 {
			state.Players = append(state.Players, p.state(now))
		}
	}
	return state
}
