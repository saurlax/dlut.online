package main

import (
	"math"
	"testing"
	"time"
)

func testRoom() *room {
	return &room{
		grid:    grid{Width: 200, Height: 20, Spawn: [2]float64{10.5, 10.5}, blocked: make([]bool, 4000)},
		members: make(map[*client]bool),
	}
}

func TestGuestNamesAndVisibility(t *testing.T) {
	key, err := guestKey(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	n := guestNumber(key, "192.0.2.5")
	r := testRoom()
	a, b := &client{}, &client{}
	r.join(a, n)
	r.join(b, n)
	if a.Name == b.Name || len([]rune(a.Name)) != 8 || a.X == b.X && a.Z == b.Z {
		t.Fatal("simultaneous guests must be distinguishable")
	}
	if got := r.snapshot(a, 1).Players; len(got) != 2 || got[0].Name != a.Name {
		t.Fatal(got)
	}
	b.X = 160
	if len(r.snapshot(a, 2).Players) != 1 {
		t.Error("distant guest included in nearby snapshot")
	}
	delete(r.members, a)
	c := &client{}
	r.join(c, guestNumber(key, "192.0.2.5"))
	if c.Name != a.Name {
		t.Error("available IP-derived name changed")
	}
}

func TestWalkBudgetAndTeleport(t *testing.T) {
	r := testRoom()
	now := time.Now()
	c := &client{lastMove: now, events: make(chan packet, 8)}
	r.join(c, 1)
	startX, startZ := c.X, c.Z
	for i := 1; i <= 5; i++ {
		r.input(c, command{Type: "move", X: 10, Z: 10, MS: 100, Run: true, Seq: uint64(i)}, now.Add(100*time.Millisecond))
	}
	if d := math.Hypot(c.X-startX, c.Z-startZ); math.Abs(d-0.65) > 1e-7 {
		t.Fatalf("movement over 100ms: %f", d)
	}
	r.grid.blocked[10*200+11] = true
	r.input(c, command{Type: "move", X: 1, MS: 100, Seq: 6}, now.Add(time.Second))
	if c.X >= 11 {
		t.Fatal("walked through blocked cell")
	}
	for i, x := range []float64{11, -1, 200} {
		r.input(c, command{Type: "teleport", X: x, Z: 10, Seq: 7 + uint64(i)}, now.Add(time.Second))
	}
	if c.Revision != 0 {
		t.Fatal("accepted blocked or outside teleport")
	}
	r.input(c, command{Type: "teleport", X: 20, Z: 15, Seq: 10}, now.Add(time.Second))
	r.input(c, command{Type: "teleport", X: 25, Z: 15, Seq: 11}, now.Add(time.Second))
	r.input(c, command{Type: "move", X: 1, MS: 100, Seq: 12, Revision: 0}, now.Add(2*time.Second))
	if c.X != 20 || c.Z != 15 || c.Revision != 1 || c.Ack != 12 {
		t.Fatalf("unexpected position after teleport: %+v", c.player)
	}
}

func TestJump(t *testing.T) {
	r := testRoom()
	now := time.Now()
	c := &client{lastMove: now}
	r.join(c, 1)
	move := command{Type: "move", MS: 50, Jump: true, Seq: 1}
	r.input(c, move, now)
	if c.state(now).JumpMS != 700 {
		t.Fatal("stationary jump did not start")
	}
	move.Seq, move.X = 2, 1
	r.grid.blocked[10*200+11] = true
	c.X = 10.99
	r.input(c, move, now.Add(300*time.Millisecond))
	if c.state(now.Add(300*time.Millisecond)).JumpMS != 400 || c.X != 10.99 {
		t.Fatal("airborne input restarted jump or crossed a blocked cell")
	}
	now = now.Add(700 * time.Millisecond)
	if c.state(now).JumpMS != 0 {
		t.Fatal("idle player did not land")
	}
	move.Seq = 3
	r.input(c, move, now)
	if c.state(now).JumpMS != 700 {
		t.Fatal("could not jump after landing")
	}
	r.input(c, command{Type: "teleport", Seq: 4, X: 20, Z: 15}, now)
	move.Seq = 5
	r.input(c, move, now)
	if c.state(now).JumpMS != 0 || c.Revision != 1 {
		t.Fatal("teleport retained jump or accepted stale input")
	}
}

func TestChatRateLimitAndSender(t *testing.T) {
	r := testRoom()
	a, b := &client{events: make(chan packet, 4)}, &client{events: make(chan packet, 4)}
	r.join(a, 3)
	r.join(b, 4)
	now := time.Now()
	r.chat(a, "   hello  ", now)
	r.chat(a, "spam", now)
	if len(b.events) != 1 {
		t.Fatal("expected one delivery")
	}
	if msg := <-b.events; msg.Name != a.Name || msg.Text != "hello" {
		t.Fatal(msg)
	}
}

func TestWalkOverAndUnderBridge(t *testing.T) {
	r := testRoom()
	// Two approach slopes and a level span over a blocked patch.
	for _, s := range [][4]float64{{12, 0, 18, 3}, {18, 3, 24, 3}, {24, 3, 30, 0}} {
		x, y, u, v := s[0], s[1], s[2], s[3]
		r.grid.floors = append(r.grid.floors, [9]float64{x, 9, y, u, 9, v, u, 12, v}, [9]float64{x, 9, y, u, 12, v, x, 12, y})
	}
	r.grid.blocked[10*200+19] = true
	c := &client{events: make(chan packet, 4)}
	r.join(c, 1)
	now := time.Now()
	move := func(x, z float64, n int) {
		for i := 0; i < n; i++ {
			now = now.Add(time.Millisecond * 100)
			r.input(c, command{Type: "move", Seq: c.Ack + 1, Revision: c.Revision, X: x, Z: z, MS: 100, Run: true}, now)
		}
	}
	move(1, 0, 16)
	if c.X < 20 || c.Y != 3 {
		t.Fatalf("failed ascent: %+v", c.player)
	}
	move(0, 1, 5)
	if c.Z > 12 || c.Y != 3 {
		t.Fatal("walked off bridge edge")
	}
	move(1, 0, 16)
	if c.X < 30 || c.Y != 0 {
		t.Fatalf("failed descent: %+v", c.player)
	}
	move(-1, 0, 32)
	if c.X >= 12 || c.Y != 0 {
		t.Fatalf("failed reverse crossing: %+v", c.player)
	}
	jump := func(z, y float64) {
		now = now.Add(time.Second)
		r.input(c, command{Type: "teleport", Seq: c.Ack + 1, X: 21, Y: y, Z: z}, now)
	}
	jump(7, 0)
	move(0, 1, 10)
	if c.Z < 13 || c.Y != 0 {
		t.Fatal("could not pass below bridge")
	}
	jump(10, 1.5)
	if c.Revision != 1 {
		t.Fatal("accepted midair teleport")
	}
	jump(10, 3)
	if c.Revision != 2 || r.snapshot(c, 1).Players[0].Y != 3 {
		t.Fatal("lost bridge elevation")
	}
	if _, ok := r.grid.floor(14, 10, 0); ok {
		t.Fatal("walked under low stairs")
	}
}

func TestModelCollisionAtDoorway(t *testing.T) {
	g := testRoom().grid
	// A door opening across a spatial partition, with a thin lintel above it.
	g.mesh = indexMesh([]triangle{
		{12, 7, 0, 12, 9.7, 0, 12, 9.7, 3},
		{12, 10.3, 0, 12, 13, 0, 12, 10.3, 3},
		{12, 9, 2.1, 12, 11, 2.1, 12, 10, 3},
	}, g.Width, g.Height)
	for _, c := range []struct {
		x, z float64
		open bool
	}{
		{12, 10, true}, {12, 9.9, false}, {12, 10.1, false}, {11.8, 9.6, false}, {12.26, 9.6, true},
	} {
		if _, ok := g.floor(c.x, c.z, 0); ok != c.open {
			t.Errorf("at (%g,%g) got open=%t", c.x, c.z, ok)
		}
	}
	// The same opening blocks a player standing on a raised landing.
	g.floors = [][9]float64{{11, 9, .25, 13, 9, .25, 12, 11, .25}}
	if _, ok := g.floor(12, 10, 0); ok {
		t.Error("walked through the lintel")
	}
}
