package main

import (
	"sync/atomic"

	"github.com/pion/webrtc/v4"
)

// Only replaceable snapshots use the unordered channel. Commands stay on the socket.
type transport struct {
	peer    *webrtc.PeerConnection
	channel atomic.Pointer[webrtc.DataChannel]
}

func (t *transport) negotiate(sdp string) (string, error) {
	var settings webrtc.SettingEngine
	settings.SetLite(true)
	settings.SetIncludeLoopbackCandidate(true)
	settings.SetSCTPMaxMessageSize(16384)
	api := webrtc.NewAPI(webrtc.WithSettingEngine(settings))
	pc, err := api.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		return "", err
	}
	t.peer = pc
	var assigned atomic.Bool
	pc.OnDataChannel(func(dc *webrtc.DataChannel) {
		if dc.Label() != "state" || !assigned.CompareAndSwap(false, true) {
			dc.Close()
			return
		}
		dc.OnOpen(func() { t.channel.Store(dc) })
		dc.OnClose(func() { t.channel.CompareAndSwap(dc, nil) })
	})
	if err = pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeOffer, SDP: sdp}); err != nil {
		return "", err
	}
	answer, err := pc.CreateAnswer(nil)
	if err != nil {
		return "", err
	}
	complete := webrtc.GatheringCompletePromise(pc)
	if err = pc.SetLocalDescription(answer); err != nil {
		return "", err
	}
	<-complete
	return pc.LocalDescription().SDP, nil
}

func (t *transport) close() {
	if t.peer != nil {
		t.peer.Close()
	}
	t.channel.Store(nil)
}
