package connector

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math/rand"
	"net"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/didi/lay/internal/protocol"
	"github.com/gorilla/websocket"
)

type Options struct {
	RelayURL, MachineID, MachineToken                       string
	Adapter, PiExecutable, PiCWD, PiModel, StatePath        string
	LocalHost                                               string
	LocalPort                                               int
	MinBackoff, MaxBackoff                                  time.Duration
	HandshakeTimeout, ControlReadyTimeout, DataReadyTimeout time.Duration
	PingInterval, StableConnection                          time.Duration
	JitterRatio                                             float64
	LogMessages                                             bool
}
type Connector struct {
	opts              Options
	mu                sync.Mutex
	cancel            context.CancelFunc
	generation        uint64
	sessionGeneration uint64
	control           *clientSocket
	data              map[*clientSocket]uint64
	piSessions        *piSessionManager
	localServer       *http.Server
	localListener     net.Listener
	stopKeepAwake     func()
	wg                sync.WaitGroup
}
type clientSocket struct {
	conn      *websocket.Conn
	mu        sync.Mutex
	closeOnce sync.Once
}

func (s *clientSocket) write(kind int, data []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_ = s.conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
	return s.conn.WriteMessage(kind, data)
}
func (s *clientSocket) json(v any) error {
	data, e := json.Marshal(v)
	if e != nil {
		return e
	}
	return s.write(websocket.TextMessage, data)
}
func (s *clientSocket) ping() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	deadline := time.Now().Add(5 * time.Second)
	_ = s.conn.SetWriteDeadline(deadline)
	return s.conn.WriteControl(websocket.PingMessage, nil, deadline)
}
func (s *clientSocket) close(code int, reason string) {
	s.closeOnce.Do(func() {
		// Close is allowed concurrently by Gorilla and interrupts a blocked write.
		_ = s.conn.Close()
	})
}

func defaults(o Options) Options {
	if o.MinBackoff == 0 {
		o.MinBackoff = 250 * time.Millisecond
	}
	if o.MaxBackoff == 0 {
		o.MaxBackoff = 10 * time.Second
	}
	if o.HandshakeTimeout == 0 {
		o.HandshakeTimeout = 5 * time.Second
	}
	if o.ControlReadyTimeout == 0 {
		o.ControlReadyTimeout = 5 * time.Second
	}
	if o.DataReadyTimeout == 0 {
		o.DataReadyTimeout = 5 * time.Second
	}
	if o.PingInterval == 0 {
		o.PingInterval = 30 * time.Second
	}
	if o.StableConnection == 0 {
		o.StableConnection = 30 * time.Second
	}
	if o.JitterRatio == 0 {
		o.JitterRatio = .2
	}
	return o
}
func New(o Options) (*Connector, error) {
	o = defaults(o)
	if o.RelayURL == "" || o.MachineID == "" || o.MachineToken == "" {
		return nil, errors.New("Relay URL and Host credentials are required")
	}
	if o.Adapter == "" {
		o.Adapter = "echo"
	}
	if o.Adapter != "echo" && o.Adapter != "pi" {
		return nil, errors.New("CONNECTOR_ADAPTER must be echo or pi")
	}
	if o.Adapter == "pi" {
		if o.PiExecutable == "" {
			path, err := exec.LookPath("pi")
			if err != nil {
				return nil, errors.New("PI_EXECUTABLE is required when pi is not in PATH")
			}
			o.PiExecutable = path
		} else {
			path, err := exec.LookPath(o.PiExecutable)
			if err != nil {
				return nil, fmt.Errorf("resolve PI_EXECUTABLE: %w", err)
			}
			o.PiExecutable = path
		}
		if o.PiCWD != "" {
			info, err := os.Stat(o.PiCWD)
			if err != nil || !info.IsDir() {
				return nil, errors.New("PI_CWD must be an existing directory")
			}
		}
		if o.StatePath == "" {
			return nil, errors.New("HOST_STATE_PATH is required in pi mode")
		}
		o.LogMessages = false
	}
	if o.LocalHost == "" {
		o.LocalHost = "127.0.0.1"
	}
	if !isLoopbackHost(o.LocalHost) {
		return nil, errors.New("HOST_LOCAL_HOST must be loopback")
	}
	connector := &Connector{opts: o, data: make(map[*clientSocket]uint64)}
	if o.Adapter == "pi" {
		manager, err := newPiSessionManager(o.PiExecutable, o.PiModel, o.StatePath, layRenderInstructions)
		if err != nil {
			return nil, err
		}
		connector.piSessions = manager
	}
	return connector, nil
}
func (c *Connector) Start() {
	c.mu.Lock()
	if c.cancel != nil {
		c.mu.Unlock()
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	c.cancel = cancel
	c.generation++
	generation := c.generation
	c.wg.Add(1)
	c.mu.Unlock()
	go func() { defer c.wg.Done(); c.controlLoop(ctx, generation) }()
	stopKeepAwake, err := startKeepAwake()
	if err != nil {
		log.Printf("macOS keep-awake unavailable: %v", err)
	} else {
		c.mu.Lock()
		c.stopKeepAwake = stopKeepAwake
		c.mu.Unlock()
	}
	if c.opts.LocalPort > 0 {
		if err := c.startLocalServer(); err != nil {
			log.Printf("Host local management unavailable: %v", err)
		}
	}
}
func (c *Connector) Stop() {
	c.mu.Lock()
	if c.cancel == nil {
		c.mu.Unlock()
		return
	}
	cancel := c.cancel
	c.cancel = nil
	c.generation++
	control := c.control
	c.control = nil
	data := make([]*clientSocket, 0, len(c.data))
	for s := range c.data {
		data = append(data, s)
	}
	localServer := c.localServer
	stopKeepAwake := c.stopKeepAwake
	c.localServer = nil
	c.localListener = nil
	c.stopKeepAwake = nil
	c.mu.Unlock()
	cancel()
	if stopKeepAwake != nil {
		stopKeepAwake()
	}
	if localServer != nil {
		shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 3*time.Second)
		_ = localServer.Shutdown(shutdownCtx)
		shutdownCancel()
	}
	if control != nil {
		control.close(websocket.CloseNormalClosure, "stopped")
	}
	for _, s := range data {
		s.close(websocket.CloseNormalClosure, "stopped")
	}
	c.wg.Wait()
	if c.piSessions != nil {
		c.piSessions.close()
	}
}
func (c *Connector) current(g uint64) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.cancel != nil && c.generation == g
}
func (c *Connector) currentSession(g, session uint64) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.cancel != nil && c.generation == g && c.sessionGeneration == session
}
func (c *Connector) url(path string) string { return strings.TrimSuffix(c.opts.RelayURL, "/") + path }
func (c *Connector) dial(ctx context.Context, path string) (*clientSocket, error) {
	dialer := websocket.Dialer{HandshakeTimeout: c.opts.HandshakeTimeout}
	headers := http.Header{"Authorization": []string{"Bearer " + c.opts.MachineToken}}
	conn, _, err := dialer.DialContext(ctx, c.url(path), headers)
	if err != nil {
		return nil, err
	}
	conn.SetReadLimit(protocol.MaxPayload)
	return &clientSocket{conn: conn}, nil
}
func (c *Connector) controlLoop(ctx context.Context, g uint64) {
	backoff := c.opts.MinBackoff
	random := rand.New(rand.NewSource(time.Now().UnixNano()))
	for c.current(g) {
		started := time.Now()
		s, err := c.dial(ctx, "/v1/control")
		if err == nil {
			c.mu.Lock()
			if c.generation == g {
				c.control = s
			}
			c.mu.Unlock()
			sessionCtx, sessionCancel := context.WithCancel(ctx)
			err = c.runControl(sessionCtx, s, g)
			sessionCancel()
			c.mu.Lock()
			if c.control == s {
				c.control = nil
			}
			data := make([]*clientSocket, 0)
			for dataSocket := range c.data {
				data = append(data, dataSocket)
			}
			c.mu.Unlock()
			for _, dataSocket := range data {
				dataSocket.close(websocket.CloseServiceRestart, "control disconnected")
			}
			s.close(websocket.CloseNormalClosure, "reconnecting")
		}
		if ctx.Err() != nil {
			return
		}
		if time.Since(started) >= c.opts.StableConnection {
			backoff = c.opts.MinBackoff
		}
		ratio := c.opts.JitterRatio
		if ratio < 0 {
			ratio = 0
		}
		delay := time.Duration(float64(backoff) * (1 - ratio + random.Float64()*2*ratio))
		if delay < 0 {
			delay = 0
		}
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
		backoff *= 2
		if backoff > c.opts.MaxBackoff {
			backoff = c.opts.MaxBackoff
		}
		_ = err
	}
}
func (c *Connector) watchdog(ctx context.Context, s *clientSocket) func() {
	done := make(chan struct{})
	var once sync.Once
	waiting := false
	var mu sync.Mutex
	s.conn.SetPongHandler(func(string) error { mu.Lock(); waiting = false; mu.Unlock(); return nil })
	go func() {
		ticker := time.NewTicker(c.opts.PingInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-done:
				return
			case <-ticker.C:
				mu.Lock()
				if waiting {
					mu.Unlock()
					s.close(websocket.CloseGoingAway, "pong timeout")
					return
				}
				waiting = true
				mu.Unlock()
				if s.ping() != nil {
					s.close(websocket.CloseGoingAway, "ping failed")
					return
				}
			}
		}
	}()
	return func() { once.Do(func() { close(done) }) }
}
func (c *Connector) runControl(ctx context.Context, s *clientSocket, g uint64) error {
	cleanup := c.watchdog(ctx, s)
	defer cleanup()
	if err := s.json(protocol.ControlRegister{Type: "control.register", Version: protocol.Version, MachineID: c.opts.MachineID}); err != nil {
		return err
	}
	_ = s.conn.SetReadDeadline(time.Now().Add(c.opts.ControlReadyTimeout))
	kind, data, err := s.conn.ReadMessage()
	if err != nil {
		return err
	}
	if kind != websocket.TextMessage {
		return errors.New("control ready must be text")
	}
	epoch, err := protocol.ParseControlReady(data)
	if err != nil {
		return err
	}
	c.mu.Lock()
	if c.generation != g || c.control != s {
		c.mu.Unlock()
		return errors.New("stale control session")
	}
	c.sessionGeneration++
	sessionGeneration := c.sessionGeneration
	c.mu.Unlock()
	_ = s.conn.SetReadDeadline(time.Time{})
	for c.currentSession(g, sessionGeneration) {
		kind, data, err = s.conn.ReadMessage()
		if err != nil {
			return err
		}
		if kind != websocket.TextMessage {
			return errors.New("control message must be text")
		}
		request, err := protocol.ParseTunnelRequest(data)
		if err != nil {
			return err
		}
		if request.Epoch != epoch {
			return errors.New("tunnel request epoch mismatch")
		}
		c.mu.Lock()
		if c.generation == g && c.sessionGeneration == sessionGeneration && c.control == s {
			c.wg.Add(1)
			go func() {
				defer c.wg.Done()
				c.openData(ctx, request, g, sessionGeneration)
			}()
		}
		c.mu.Unlock()
	}
	return nil
}
func (c *Connector) openData(ctx context.Context, request protocol.TunnelRequest, g, sessionGeneration uint64) {
	if c.opts.LogMessages {
		log.Printf("tunnel opening id=%s", request.TunnelID)
	}
	s, err := c.dial(ctx, "/v1/data")
	if err != nil {
		return
	}
	c.mu.Lock()
	if c.generation != g || c.sessionGeneration != sessionGeneration {
		c.mu.Unlock()
		s.close(websocket.CloseNormalClosure, "stale")
		return
	}
	c.data[s] = sessionGeneration
	c.mu.Unlock()
	defer func() {
		if c.opts.LogMessages {
			log.Printf("tunnel closed id=%s", request.TunnelID)
		}
		s.close(websocket.CloseNormalClosure, "closed")
		c.mu.Lock()
		delete(c.data, s)
		c.mu.Unlock()
	}()
	cleanup := c.watchdog(ctx, s)
	defer cleanup()
	if s.json(protocol.DataOpen{Type: "data.open", Version: protocol.Version, MachineID: c.opts.MachineID, TunnelID: request.TunnelID, Epoch: request.Epoch, Capability: request.Capability}) != nil {
		return
	}
	_ = s.conn.SetReadDeadline(time.Now().Add(c.opts.DataReadyTimeout))
	kind, data, err := s.conn.ReadMessage()
	if err != nil || kind != websocket.TextMessage || protocol.ParseReady(data, "data.ready", request.TunnelID) != nil {
		return
	}
	_ = s.conn.SetReadDeadline(time.Time{})
	if c.opts.Adapter == "pi" {
		c.runManagedPiTunnel(s)
		return
	}
	for c.currentSession(g, sessionGeneration) {
		kind, data, err = s.conn.ReadMessage()
		if err != nil {
			return
		}
		if c.opts.LogMessages {
			switch kind {
			case websocket.TextMessage:
				log.Printf("tunnel id=%s received text bytes=%d message=%q", request.TunnelID, len(data), data)
			case websocket.BinaryMessage:
				log.Printf("tunnel id=%s received binary bytes=%d", request.TunnelID, len(data))
			}
		}
		if s.write(kind, data) != nil {
			return
		}
		if c.opts.LogMessages {
			switch kind {
			case websocket.TextMessage:
				log.Printf("tunnel id=%s sent text bytes=%d", request.TunnelID, len(data))
			case websocket.BinaryMessage:
				log.Printf("tunnel id=%s sent binary bytes=%d", request.TunnelID, len(data))
			}
		}
	}
}
func OptionsFromEnv(getenv func(string) string) (Options, error) {
	localPort := 0
	if value := strings.TrimSpace(getenv("HOST_LOCAL_PORT")); value != "" {
		parsed, err := strconv.Atoi(value)
		if err != nil || parsed < 0 || parsed > 65535 {
			return Options{}, errors.New("HOST_LOCAL_PORT must be a valid port")
		}
		localPort = parsed
	}
	return Options{
		RelayURL: WebSocketBase(getenv("RELAY_URL")),
		Adapter:  getenv("CONNECTOR_ADAPTER"), PiExecutable: getenv("PI_EXECUTABLE"), PiCWD: getenv("PI_CWD"), PiModel: getenv("PI_MODEL"), StatePath: getenv("HOST_STATE_PATH"),
		LocalHost: getenv("HOST_LOCAL_HOST"), LocalPort: localPort,
		LogMessages: getenv("LOG_MESSAGES") == "1",
	}, nil
}

// layRenderInstructions 注入到 Pi 首次创建会话的系统提示词，
// 让 agent 了解 Lay 移动端的渲染能力与输出约定。
const layRenderInstructions = `[Lay 客户端渲染约定]
你的回复会展示在 Lay 移动端：
1. 画流程图、时序图、状态图时，用 mermaid 代码块输出（语言标记为 mermaid），客户端自动渲染为图形。
2. 小段 HTML 用 html preview 代码块内嵌输出（如 html preview h=224，h 为预览高度、可省略），客户端自动渲染预览；避免直接粘贴大段 HTML 源码。
3. 完整 HTML 页面先保存为本地文件（如 /tmp/demo.html），再用 html preview 代码块加 @ 路径输出（如 html preview @/tmp/demo.html），客户端自动读取并渲染该文件。
4. Markdown 表格、代码块、列表、链接等标准语法均支持渲染。`
