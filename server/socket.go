package main

import (
	"crypto/rand"
	"encoding/json"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"
	"github.com/pocketbase/pocketbase/core"
)

type command struct {
	Type          string
	Seq           uint64
	Revision      int
	X, Z, Yaw, MS float64
	Run           bool
	Text, SDP     string
}

type packet struct {
	Type    string   `json:"type"`
	Tick    uint64   `json:"tick,omitempty"`
	Players []player `json:"players,omitempty"`
	Name    string   `json:"name,omitempty"`
	Text    string   `json:"text,omitempty"`
	SDP     string   `json:"sdp,omitempty"`
}

type client struct {
	player
	socket                       *websocket.Conn
	events                       chan packet
	rtc                          transport
	lastMove, nextJump, nextChat time.Time
	credit                       float64
}

func (c *client) queue(p packet) {
	select {
	case c.events <- p:
	default:
		c.socket.Close()
	}
}

func (r *room) chat(c *client, text string, now time.Time) {
	text = strings.TrimSpace(text)
	if text == "" || utf8.RuneCountInString(text) > 200 || now.Before(c.nextChat) {
		c.queue(packet{Type: "error", Text: "每秒可发送一条，最多 200 字"})
		return
	}
	c.nextChat = now.Add(time.Second)
	r.Lock()
	defer r.Unlock()
	for p := range r.members {
		p.queue(packet{Type: "chat", Name: c.Name, Text: text})
	}
}

func (r *room) connect(e *core.RequestEvent, number uint32) error {
	var upgrade websocket.Upgrader
	ws, err := upgrade.Upgrade(e.Response, e.Request, nil)
	if err != nil {
		return nil
	}
	c := &client{player: player{ID: rand.Text()}, socket: ws, events: make(chan packet, 32), lastMove: time.Now(), credit: 0.15}
	r.join(c, number)
	defer func() {
		r.Lock()
		delete(r.members, c)
		r.Unlock()
		ws.Close()
		c.rtc.close()
	}()
	ws.SetReadLimit(16384)
	ws.SetReadDeadline(time.Now().Add(45 * time.Second))
	ws.SetPongHandler(func(string) error { return ws.SetReadDeadline(time.Now().Add(45 * time.Second)) })
	done := make(chan struct{})
	defer close(done)
	go r.write(c, done)
	start := time.Now()
	count := 0
	offered := false
	for {
		var m command
		if ws.ReadJSON(&m) != nil {
			return nil
		}
		now := time.Now()
		if now.Sub(start) >= time.Second {
			count = 0
			start = now
		}
		count++
		if count > 75 {
			return nil
		}
		switch m.Type {
		case "move", "teleport":
			r.input(c, m, now)
		case "chat":
			r.chat(c, m.Text, now)
		case "offer":
			if offered {
				continue
			}
			offered = true
			answer, err := c.rtc.negotiate(m.SDP)
			if err != nil {
				c.rtc.close()
				c.queue(packet{Type: "fallback"})
				continue
			}
			c.queue(packet{Type: "answer", SDP: answer})
		case "fallback":
			c.rtc.close()
		}
	}
}

func (r *room) write(c *client, done <-chan struct{}) {
	defer c.socket.Close()
	ticker := time.NewTicker(50 * time.Millisecond)
	defer ticker.Stop()
	var tick uint64
	for {
		var p packet
		select {
		case <-done:
			return
		case p = <-c.events:
		case <-ticker.C:
			tick++
			if tick%300 == 0 {
				if c.socket.WriteControl(websocket.PingMessage, nil, time.Now().Add(3*time.Second)) != nil {
					return
				}
			}
			p = r.snapshot(c, tick)
			if dc := c.rtc.channel.Load(); dc != nil {
				data, err := json.Marshal(p)
				if err != nil {
					return
				}
				if len(data) < 16000 && dc.BufferedAmount() < 32768 && dc.SendText(string(data)) == nil {
					continue
				}
			}
		}
		c.socket.SetWriteDeadline(time.Now().Add(4 * time.Second))
		if c.socket.WriteJSON(p) != nil {
			return
		}
	}
}
