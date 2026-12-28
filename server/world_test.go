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
