// Diagnostic only: synthetic full-duplex participants; no product code changes.
package main

import (
	"encoding/binary"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/livekit/livekit-cli/v2/pkg/provider"
	"github.com/livekit/mediatransportutil/pkg/pacer"
	"github.com/livekit/protocol/livekit"
	protoLogger "github.com/livekit/protocol/logger"
	lksdk "github.com/livekit/server-sdk-go/v2"
	"github.com/pion/rtp/codecs"
	"github.com/pion/webrtc/v4"
)

type trackCounter struct {
	mu                                  sync.Mutex
	Kind                                string `json:"kind"`
	Owner                               int    `json:"owner"`
	Source                              string `json:"source"`
	first, high, unique, bytes, packets int64
	seen                                [4096]int64
	last                                time.Time
	firstTime                           time.Time
	width, height                       int
	started                             bool
}

func (t *trackCounter) add(seq uint16, size int) {
	t.mu.Lock()
	defer t.mu.Unlock()
	ext := int64(seq)
	if !t.started {
		t.first = ext
		t.high = ext
		t.started = true
		t.firstTime = time.Now()
	} else {
		ext = t.high + int64(int16(seq-uint16(t.high)))
		if ext > t.high {
			t.high = ext
		}
	}
	idx := uint16(seq) % 4096
	if t.seen[idx] != ext+1 {
		t.unique++
		t.seen[idx] = ext + 1
	}
	t.bytes += int64(size)
	t.packets++
	t.last = time.Now()
}
func (t *trackCounter) snapshot() map[string]any {
	t.mu.Lock()
	defer t.mu.Unlock()
	expected := int64(0)
	if t.started {
		expected = t.high - t.first + 1
	}
	missing := max(int64(0), expected-t.unique)
	loss := float64(0)
	if expected > 0 {
		loss = 100 * float64(missing) / float64(expected)
	}
	age := float64(-1)
	if !t.last.IsZero() {
		age = time.Since(t.last).Seconds()
	}
	kbps := float64(0)
	if t.started {
		kbps = float64(t.bytes) * 8 / time.Since(t.firstTime).Seconds() / 1000
	}
	return map[string]any{"kind": t.Kind, "owner": t.Owner, "source": t.Source, "receivedUnique": t.unique, "expectedPackets": expected, "missingPackets": missing, "lossPct": loss, "bytes": t.bytes, "lastPacketAgeSec": age, "receivedKbps": kbps, "width": t.width, "height": t.height}
}
func (t *trackCounter) dimensions(payload []byte) {
	if len(payload) < 2 || payload[0]&0x10 == 0 {
		return
	}
	var vp8 codecs.VP8Packet
	frame, err := vp8.Unmarshal(payload)
	if err != nil || vp8.S != 1 || vp8.PID != 0 || len(frame) < 10 || frame[0]&1 != 0 || frame[3] != 0x9d || frame[4] != 1 || frame[5] != 0x2a {
		return
	}
	width := (int(frame[6]) | int(frame[7])<<8) & 0x3fff
	height := (int(frame[8]) | int(frame[9])<<8) & 0x3fff
	t.mu.Lock()
	t.width = width
	t.height = height
	t.mu.Unlock()
}

type client struct {
	id          int
	room        *lksdk.Room
	mu          sync.Mutex
	tracks      map[string]*trackCounter
	joined      atomic.Bool
	errors      atomic.Int64
	reconnects  atomic.Int64
	disconnects atomic.Int64
	ready       atomic.Bool
	serial      atomic.Int64
	videoSlots  int
	page        atomic.Int64
	videoCount  int
	audioCount  int
	relay       bool
}

func (c *client) wantVideo(source int) bool {
	if source == c.id || source >= c.videoCount || source < 0 {
		return false
	}
	available := make([]int, 0, c.videoCount)
	for i := 0; i < c.videoCount; i++ {
		if i != c.id {
			available = append(available, i)
		}
	}
	if len(available) == 0 {
		return false
	}
	start := int(c.page.Load()) * c.videoSlots % len(available)
	for k := 0; k < min(c.videoSlots, len(available)); k++ {
		if available[(start+k)%len(available)] == source {
			return true
		}
	}
	return false
}
func sourceID(p *lksdk.RemoteParticipant) int {
	parts := strings.Split(p.Identity(), "-")
	i, _ := strconv.Atoi(parts[len(parts)-1])
	return i
}
func (c *client) subscribe(pub *lksdk.RemoteTrackPublication, p *lksdk.RemoteParticipant) {
	desired := pub.Kind() == lksdk.TrackKindAudio || c.wantVideo(sourceID(p))
	if pub.Kind() == lksdk.TrackKindVideo {
		pub.SetVideoQuality(livekit.VideoQuality_HIGH)
	}
	if err := pub.SetSubscribed(desired); err != nil {
		c.errors.Add(1)
	}
}
func (c *client) receive(track *webrtc.TrackRemote, pub *lksdk.RemoteTrackPublication, p *lksdk.RemoteParticipant) {
	key := fmt.Sprintf("%s-%d", pub.SID(), c.serial.Add(1))
	counter := &trackCounter{Kind: track.Kind().String(), Owner: c.id, Source: p.Identity()}
	c.mu.Lock()
	c.tracks[key] = counter
	c.mu.Unlock()
	go func() {
		buf := make([]byte, 8192)
		for {
			n, _, err := track.Read(buf)
			if err != nil {
				return
			}
			if n < 12 {
				continue
			}
			header := 12 + 4*int(buf[0]&15)
			if header > n {
				continue
			}
			if buf[0]&16 != 0 {
				if header+4 > n {
					continue
				}
				header += 4 + 4*int(binary.BigEndian.Uint16(buf[header+2:header+4]))
			}
			end := n
			if buf[0]&32 != 0 {
				end -= int(buf[n-1])
			}
			if header > end {
				continue
			}
			counter.add(binary.BigEndian.Uint16(buf[2:4]), end-header)
			if counter.Kind == "video" {
				counter.dimensions(buf[header:end])
			}
		}
	}()
}
func (c *client) start(url, roomName string, video, audio bool, resolution, codec string) error {
	c.room = lksdk.NewRoom(&lksdk.RoomCallback{
		OnDisconnected: func() {
			if c.ready.Load() {
				c.disconnects.Add(1)
			}
		},
		OnReconnecting: func() { c.reconnects.Add(1) },
		ParticipantCallback: lksdk.ParticipantCallback{
			OnTrackPublished: c.subscribe, OnTrackSubscribed: c.receive,
			OnTrackSubscriptionFailed: func(string, *lksdk.RemoteParticipant) { c.errors.Add(1) },
		},
	})
	options := []lksdk.ConnectOption{lksdk.WithAutoSubscribe(false), lksdk.WithConnectTimeout(20 * time.Second), lksdk.WithPacer(pacer.NewPacerFactory(pacer.LeakyBucketPacer, pacer.WithBitrate(3000000), pacer.WithSendInterval(5*time.Millisecond), pacer.WithMaxLatency(500*time.Millisecond)))}
	if c.relay {
		options = append(options, lksdk.WithICETransportPolicy(webrtc.ICETransportPolicyRelay))
	}
	err := c.room.JoinWithToken(url, tokens[c.id], options...)
	if err != nil {
		return fmt.Errorf("join client %d: %w", c.id, err)
	}
	c.joined.Store(true)
	c.ready.Store(true)
	for _, p := range c.room.GetRemoteParticipants() {
		for _, publication := range p.TrackPublications() {
			if pub, ok := publication.(*lksdk.RemoteTrackPublication); ok {
				c.subscribe(pub, p)
			}
		}
	}
	if audio {
		looper, e := provider.CreateAudioLooper()
		if e != nil {
			return e
		}
		track, e := lksdk.NewLocalTrack(looper.Codec())
		if e != nil {
			return e
		}
		if e = track.StartWrite(looper, nil); e != nil {
			return e
		}
		if _, e = c.room.LocalParticipant.PublishTrack(track, &lksdk.TrackPublicationOptions{Name: "capacity-audio", Source: livekit.TrackSource_MICROPHONE}); e != nil {
			return e
		}
	}
	if video {
		var loopers []provider.VideoLooper
		var e error
		if resolution == "study" {
			loopers, e = provider.CreateStudyVideoLoopers()
		} else {
			loopers, e = provider.CreateVideoLoopers(resolution, codec, true)
		}
		if e != nil {
			return e
		}
		tracks := make([]*lksdk.LocalTrack, 0, len(loopers))
		for i, looper := range loopers {
			layer := looper.ToLayer(livekit.VideoQuality(i))
			track, e := lksdk.NewLocalTrack(looper.Codec(), lksdk.WithSimulcast("capacity-video", layer))
			if e != nil {
				return e
			}
			if e = track.StartWrite(looper, nil); e != nil {
				return e
			}
			tracks = append(tracks, track)
		}
		if _, e = c.room.LocalParticipant.PublishSimulcastTrack(tracks, &lksdk.TrackPublicationOptions{Name: "capacity-video", Source: livekit.TrackSource_CAMERA}); e != nil {
			return e
		}
	}
	return nil
}
func expected(c *client) (int, int) {
	a := c.audioCount
	if c.id < c.audioCount {
		a--
	}
	v := c.videoCount
	if c.id < c.videoCount {
		v--
	}
	v = min(v, c.videoSlots)
	return a, v
}
func snapshot(clients []*client) map[string]any {
	tracks := make([]map[string]any, 0)
	peers := make([]map[string]any, 0)
	var unique, missing, bytes int64
	errors, reconnects, disconnects := int64(0), int64(0), int64(0)
	activeA, activeV, expectedA, expectedV := 0, 0, 0, 0
	losses := []float64{}
	for _, c := range clients {
		ea, ev := expected(c)
		expectedA += ea
		expectedV += ev
		ca, cv := 0, 0
		c.mu.Lock()
		for _, t := range c.tracks {
			s := t.snapshot()
			tracks = append(tracks, s)
			unique += s["receivedUnique"].(int64)
			missing += s["missingPackets"].(int64)
			bytes += s["bytes"].(int64)
			age := s["lastPacketAgeSec"].(float64)
			if age >= 0 && age < 3 {
				if t.Kind == "audio" {
					ca++
				} else {
					cv++
				}
			}
		}
		c.mu.Unlock()
		activeA += ca
		activeV += cv
		errors += c.errors.Load()
		reconnects += c.reconnects.Load()
		disconnects += c.disconnects.Load()
		network := map[string]any{}
		rtt := float64(0)
		upLost, upReceived := int64(0), int64(0)
		jitter := float64(0)
		network["iceRttMs"] = rtt
		network["uplinkLostPacketsRTCP"] = upLost
		network["uplinkReceivedPacketsRTCP"] = upReceived
		network["uplinkJitterMaxMs"] = jitter
		peers = append(peers, map[string]any{"id": c.id, "activeAudio": ca, "activeVideo": cv, "expectedAudio": ea, "expectedVideo": ev, "network": network})
	}
	loss := float64(0)
	if unique+missing > 0 {
		loss = 100 * float64(missing) / float64(unique+missing)
	}
	for _, t := range tracks {
		if t["expectedPackets"].(int64) > 0 {
			losses = append(losses, t["lossPct"].(float64))
		}
	}
	sort.Float64s(losses)
	p95 := float64(0)
	if len(losses) > 0 {
		p95 = losses[min(len(losses)-1, int(float64(len(losses))*.95))]
	}
	return map[string]any{"activeAudio": activeA, "activeVideo": activeV, "expectedAudio": expectedA, "expectedVideo": expectedV, "uniquePackets": unique, "missingPackets": missing, "packetLossPct": loss, "trackLossP95Pct": p95, "receivedBytes": bytes, "subscriptionErrors": errors, "reconnects": reconnects, "disconnects": disconnects, "peers": peers, "tracks": tracks}
}
func emit(value any) { b, _ := json.Marshal(value); fmt.Println(string(b)) }

var tokens map[int]string

func resetCounters(clients []*client) {
	for _, c := range clients {
		c.mu.Lock()
		for _, t := range c.tracks {
			t.mu.Lock()
			t.started = false
			t.first = 0
			t.high = 0
			t.unique = 0
			t.bytes = 0
			t.packets = 0
			t.seen = [4096]int64{}
			t.mu.Unlock()
		}
		c.mu.Unlock()
	}
}
func paths(clients []*client) []map[string]any {
	out := []map[string]any{}
	for _, c := range clients {
		for _, pc := range []*webrtc.PeerConnection{c.room.LocalParticipant.GetPublisherPeerConnection(), c.room.LocalParticipant.GetSubscriberPeerConnection()} {
			if pc == nil {
				continue
			}
			stats := pc.GetStats()
			for _, v := range stats {
				if pair, ok := v.(webrtc.ICECandidatePairStats); ok && pair.Nominated {
					if candidate, ok := stats[pair.LocalCandidateID].(webrtc.ICECandidateStats); ok {
						out = append(out, map[string]any{"id": c.id, "type": candidate.CandidateType.String(), "protocol": candidate.Protocol, "relayProtocol": candidate.RelayProtocol, "url": candidate.URL, "rttMs": pair.CurrentRoundTripTime * 1000})
					}
				}
			}
		}
	}
	return out
}
func main() {
	if log, err := protoLogger.NewZapLogger(&protoLogger.Config{Level: "warn", JSON: true}); err == nil {
		lksdk.SetLogger(log)
		protoLogger.SetLogger(log, "capacity")
	}
	first := flag.Int("first", 0, "")
	count := flag.Int("count", 10, "")
	tokenFile := flag.String("tokens", "", "")
	n := flag.Int("participants", 50, "")
	videos := flag.Int("videos", 10, "")
	audios := flag.Int("audios", 10, "")
	seconds := flag.Int("seconds", 120, "")
	slots := flag.Int("slots", 6, "")
	rotate := flag.Bool("rotate", false, "")
	relay := flag.Bool("relay", false, "")
	res := flag.String("resolution", "high", "")
	codec := flag.String("codec", "vp8", "")
	room := flag.String("room", "", "")
	flag.Parse()
	if *n < 2 || *n > 50 || *videos > *n || *audios > *n || !strings.HasPrefix(*room, "axe-capacity-20261213-external-") || *count < 1 || *count > 10 || *first < 0 || *first+*count > *n {
		panic("Invalid restricted test configuration")
	}
	data, err := os.ReadFile(*tokenFile)
	if err != nil {
		panic("Missing scoped participant tokens")
	}
	if json.Unmarshal(data, &tokens) != nil {
		panic("Invalid scoped participant tokens")
	}
	clients := make([]*client, *count)
	for i := range clients {
		clients[i] = &client{id: i + *first, tracks: map[string]*trackCounter{}, videoSlots: *slots, videoCount: *videos, audioCount: *audios, relay: *relay}
	}
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt)
	defer func() {
		for _, c := range clients {
			c.ready.Store(false)
			if c.room != nil {
				c.room.Disconnect()
			}
		}
	}()
	var wg sync.WaitGroup
	var failures atomic.Int64
	for i, c := range clients {
		wg.Add(1)
		go func(i int, c *client) {
			defer wg.Done()
			if err := c.start(os.Getenv("LIVEKIT_URL"), *room, c.id < *videos, c.id < *audios, *res, *codec); err != nil {
				failures.Add(1)
				emit(map[string]any{"event": "client-error", "id": i, "error": err.Error()})
			}
		}(i, c)
		time.Sleep(1500 * time.Millisecond)
	}
	wg.Wait()
	emit(map[string]any{"event": "joined", "participants": *n, "joinFailures": failures.Load(), "videos": *videos, "audios": *audios, "durationSec": *seconds})
	if failures.Load() > 0 {
		emit(map[string]any{"event": "failed", "reason": "join-failures"})
		return
	}
	deadline := time.Now().Add(15 * time.Minute)
	var startAt float64
	for time.Now().Before(deadline) {
		var m map[string]any
		if json.Unmarshal([]byte(clients[0].room.Metadata()), &m) == nil {
			if value, ok := m["startAt"].(float64); ok {
				startAt = value
				break
			}
		}
		time.Sleep(time.Second)
	}
	if startAt == 0 {
		emit(map[string]any{"event": "failed", "reason": "barrier-timeout"})
		return
	}
	emit(map[string]any{"event": "paths", "paths": paths(clients)})
	wait := time.Until(time.UnixMilli(int64(startAt)))
	if wait > 0 {
		time.Sleep(wait)
	}
	resetCounters(clients)
	emit(map[string]any{"event": "measurement", "startAt": startAt, "localCount": *count})
	start := time.Now()
	tick := time.NewTicker(10 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-stop:
			emit(map[string]any{"event": "final", "elapsedSec": time.Since(start).Seconds(), "interrupted": true, "joinFailures": failures.Load(), "stats": snapshot(clients)})
			return
		case <-tick.C:
			elapsed := time.Since(start).Seconds()
			s := snapshot(clients)
			s["event"] = "sample"
			s["elapsedSec"] = elapsed
			delete(s, "tracks")
			delete(s, "peers")
			emit(s)
			if elapsed >= float64(*seconds) {
				emit(map[string]any{"event": "final", "elapsedSec": elapsed, "joinFailures": failures.Load(), "stats": snapshot(clients)})
				return
			}
			if *rotate && int(elapsed)%60 < 10 {
				for _, c := range clients {
					c.page.Add(1)
					for _, p := range c.room.GetRemoteParticipants() {
						for _, pub := range p.TrackPublications() {
							if r, ok := pub.(*lksdk.RemoteTrackPublication); ok && r.Kind() == lksdk.TrackKindVideo {
								c.subscribe(r, p)
							}
						}
					}
				}
			}
		}
	}
}
