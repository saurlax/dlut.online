package main

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"sync"
	"time"
)

type grid struct {
	Width, Height int
	Spawn         [2]float64
	blocked       []bool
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
	}
	if err = json.Unmarshal(data, &index); err != nil {
		return g, err
	}
	g = grid{index.Width, index.Height, index.Spawn, make([]bool, index.Width*index.Height)}
	for i := 0; i < len(index.Blocked); i += 2 {
		for j := index.Blocked[i]; j < index.Blocked[i+1]; j++ {
			g.blocked[j] = true
		}
	}
	if !g.open(g.Spawn[0], g.Spawn[1]) {
		return g, fmt.Errorf("invalid spawn in %s", path)
	}
	return g, nil
}

func (g grid) open(x, z float64) bool {
	return x >= 0 && z >= 0 && x < float64(g.Width) && z < float64(g.Height) && !g.blocked[int(z)*g.Width+int(x)]
}

type player struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	X        float64 `json:"x"`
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
		if !r.grid.open(x, z) {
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
			c.X, c.Z = x, z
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
		if now.Before(c.nextTeleport) || !r.grid.open(m.X, m.Z) {
			c.queue(packet{Type: "error", Text: "请稍后选择可通行的地点"})
			return
		}
		c.nextTeleport = now.Add(time.Second)
		c.X, c.Z = m.X, m.Z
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
	c.credit = min(0.25, c.credit+now.Sub(c.lastMove).Seconds())
	c.lastMove = now
	dt := min(m.MS/1000, c.credit)
	c.credit -= dt
	speed := 3.6
	if m.Run {
		speed = 6.5
	}
	scale := dt * speed / max(1, math.Hypot(m.X, m.Z))
	x, z := c.X+m.X*scale, c.Z+m.Z*scale
	if r.grid.open(x, c.Z) {
		c.X = x
	}
	if r.grid.open(c.X, z) {
		c.Z = z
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
