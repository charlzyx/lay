package relay

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/didi/lay/internal/auth"
	"github.com/didi/lay/internal/protocol"
	"github.com/didi/lay/internal/store"
	"github.com/gorilla/websocket"
)

const maxPayload = protocol.MaxPayload

type Options struct {
	Host                   string
	Port                   int
	AllowedOrigins         map[string]struct{}
	MaxTunnelsPerMachine   int
	MaxBufferedBytes       int
	MaxGlobalBufferedBytes int
	MaxTotalSockets        int
	MaxPendingWeb          int
	MaxPendingPerIP        int
	FirstMessageTimeout    time.Duration
	DataOpenTimeout        time.Duration
	HeartbeatInterval      time.Duration
	DBPath                 string
	BootstrapAdminUsername string
	BootstrapAdminHash     string
	PublicRelayEndpoint    string
}
type controlSession struct {
	socket *socket
	epoch  string
}
type tunnel struct {
	id, machineID    string
	epoch            string
	capability       string
	accountSessionID int64
	web, data        *socket
	ready            bool
	pending          bool
	done             bool
	timer            *time.Timer
}
type Relay struct {
	server      *http.Server
	listener    net.Listener
	opts        Options
	mu          sync.Mutex
	authGate    sync.Mutex
	controls    map[string]*controlSession
	tunnels     map[string]*tunnel
	budget      *byteBudget
	all         map[*socket]struct{}
	socketCount int
	pendingWeb  int
	pendingIP   map[string]int
	closed      bool
	store       *store.Store
	apiLimiter  *apiRateLimiter
}

func defaults(o Options) Options {
	if o.Host == "" {
		o.Host = "127.0.0.1"
	}
	if o.MaxTunnelsPerMachine == 0 {
		o.MaxTunnelsPerMachine = 10
	}
	if o.MaxBufferedBytes == 0 {
		o.MaxBufferedBytes = 256 * 1024
	}
	if o.MaxGlobalBufferedBytes == 0 {
		o.MaxGlobalBufferedBytes = 16 * 1024 * 1024
	}
	if o.MaxTotalSockets == 0 {
		o.MaxTotalSockets = 128
	}
	if o.MaxPendingWeb == 0 {
		o.MaxPendingWeb = 128
	}
	if o.FirstMessageTimeout == 0 {
		o.FirstMessageTimeout = 5 * time.Second
	}
	if o.DataOpenTimeout == 0 {
		o.DataOpenTimeout = 10 * time.Second
	}
	if o.HeartbeatInterval == 0 {
		o.HeartbeatInterval = 30 * time.Second
	}
	return o
}
func Start(o Options) (*Relay, error) {
	o = defaults(o)
	if strings.TrimSpace(o.DBPath) == "" || strings.TrimSpace(o.BootstrapAdminUsername) == "" || strings.TrimSpace(o.BootstrapAdminHash) == "" || strings.TrimSpace(o.PublicRelayEndpoint) == "" {
		return nil, errors.New("DB, bootstrap admin and public Relay endpoint are required")
	}
	r := &Relay{opts: o, controls: make(map[string]*controlSession), tunnels: make(map[string]*tunnel), all: make(map[*socket]struct{}), pendingIP: make(map[string]int), budget: &byteBudget{max: o.MaxGlobalBufferedBytes}, apiLimiter: newAPIRateLimiter(4096)}
	if o.DBPath != "" {
		identityStore, err := store.Open(o.DBPath)
		if err != nil {
			return nil, err
		}
		if err = identityStore.BootstrapAdmin(context.Background(), o.BootstrapAdminUsername, o.BootstrapAdminHash); err != nil {
			_ = identityStore.Close()
			return nil, err
		}
		r.store = identityStore
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/", r.adminPage)
	mux.HandleFunc("/healthz", r.health)
	mux.HandleFunc("/v1/control", r.control)
	mux.HandleFunc("/v1/tunnels", r.web)
	mux.HandleFunc("/v1/data", r.data)
	mux.HandleFunc("/v1/auth/login", r.authLogin)
	mux.HandleFunc("/v1/auth/me", r.authMe)
	mux.HandleFunc("/v1/auth/logout", r.authLogout)
	mux.HandleFunc("/v1/device/authorizations", r.deviceAuthorize)
	mux.HandleFunc("/v1/device/authorizations/token", r.deviceToken)
	mux.HandleFunc("/v1/device/authorizations/ack", r.deviceAck)
	mux.HandleFunc("/v1/pairings/confirm", r.pairingConfirm)
	mux.HandleFunc("/v1/hosts", r.hostsAPI)
	mux.HandleFunc("/v1/hosts/", r.hostAPI)
	r.server = &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	ln, err := net.Listen("tcp", net.JoinHostPort(o.Host, strconv.Itoa(o.Port)))
	if err != nil {
		if r.store != nil {
			_ = r.store.Close()
		}
		return nil, err
	}
	r.listener = ln
	go func() { _ = r.server.Serve(ln) }()
	return r, nil
}
func (r *Relay) Port() int        { return r.listener.Addr().(*net.TCPAddr).Port }
func (r *Relay) TunnelCount() int { r.mu.Lock(); defer r.mu.Unlock(); return len(r.tunnels) }
func (r *Relay) ControlOnline(id string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	_, ok := r.controls[id]
	return ok
}
func (r *Relay) Close() error {
	r.mu.Lock()
	if r.closed {
		r.mu.Unlock()
		return nil
	}
	r.closed = true
	all := make([]*socket, 0, len(r.all))
	for s := range r.all {
		all = append(all, s)
	}
	for _, t := range r.tunnels {
		if t.timer != nil {
			t.timer.Stop()
		}
	}
	r.tunnels = make(map[string]*tunnel)
	r.controls = make(map[string]*controlSession)
	r.mu.Unlock()
	for _, s := range all {
		s.shutdown(websocket.CloseGoingAway, "relay shutting down")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	err := r.server.Shutdown(ctx)
	for _, s := range all {
		select {
		case <-s.done:
		case <-ctx.Done():
			if err == nil {
				err = ctx.Err()
			}
			if r.store != nil {
				_ = r.store.Close()
			}
			return err
		}
	}
	if r.store != nil {
		if closeErr := r.store.Close(); err == nil {
			err = closeErr
		}
	}
	return err
}
func (r *Relay) health(w http.ResponseWriter, req *http.Request) {
	if req.Method != http.MethodGet {
		http.NotFound(w, req)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write([]byte(`{"status":"ok"}`))
}
func rejectHTTP(w http.ResponseWriter, status int) { http.Error(w, http.StatusText(status), status) }
func (r *Relay) begin(req *http.Request, web bool) (string, bool) {
	ip, _, err := net.SplitHostPort(req.RemoteAddr)
	if err != nil {
		ip = req.RemoteAddr
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed || r.socketCount >= r.opts.MaxTotalSockets || (web && r.pendingWeb >= r.opts.MaxPendingWeb) || (r.opts.MaxPendingPerIP > 0 && r.pendingIP[ip] >= r.opts.MaxPendingPerIP) {
		return ip, false
	}
	r.socketCount++
	r.pendingIP[ip]++
	if web {
		r.pendingWeb++
	}
	return ip, true
}
func (r *Relay) opened(conn *websocket.Conn) *socket {
	s := newSocket(conn, r.opts.MaxBufferedBytes, r.budget, r.opts.HeartbeatInterval)
	r.mu.Lock()
	r.all[s] = struct{}{}
	r.mu.Unlock()
	return s
}
func (r *Relay) finishIP(ip string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.pendingIP[ip] <= 1 {
		delete(r.pendingIP, ip)
	} else {
		r.pendingIP[ip]--
	}
}
func (r *Relay) finishWeb() {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.pendingWeb > 0 {
		r.pendingWeb--
	}
}
func (r *Relay) finishTunnelPending(t *tunnel) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if t.pending {
		t.pending = false
		if r.pendingWeb > 0 {
			r.pendingWeb--
		}
	}
}
func (r *Relay) untrack(s *socket) {
	r.mu.Lock()
	if _, ok := r.all[s]; ok {
		delete(r.all, s)
		r.socketCount--
	}
	r.mu.Unlock()
}
func (r *Relay) upgrader() websocket.Upgrader {
	return websocket.Upgrader{ReadBufferSize: 4096, WriteBufferSize: 4096, CheckOrigin: func(*http.Request) bool { return true }}
}
func (r *Relay) upgrade(w http.ResponseWriter, req *http.Request, web bool) (*socket, string, bool) {
	ip, ok := r.begin(req, web)
	if !ok {
		rejectHTTP(w, http.StatusServiceUnavailable)
		return nil, "", false
	}
	upgrader := r.upgrader()
	conn, err := upgrader.Upgrade(w, req, nil)
	if err != nil {
		r.finishIP(ip)
		if web {
			r.finishWeb()
		}
		r.mu.Lock()
		r.socketCount--
		r.mu.Unlock()
		return nil, "", false
	}
	return r.opened(conn), ip, true
}

type machineAuthentication struct {
	token  string
	hostID string
}

func (r *Relay) machineAuthentication(req *http.Request) (machineAuthentication, bool) {
	token, ok := auth.Bearer(req.Header.Get("Authorization"))
	if !ok {
		return machineAuthentication{}, false
	}
	if !strings.HasPrefix(token, "lay_h1_") || r.store == nil {
		return machineAuthentication{}, false
	}
	credential, err := r.store.FindHostCredential(req.Context(), auth.TokenHash(token))
	if err != nil {
		return machineAuthentication{}, false
	}
	return machineAuthentication{token: token, hostID: credential.Host.ID}, true
}

func (r *Relay) validateDynamicHost(req *http.Request, authentication machineAuthentication, machineID string) bool {
	if authentication.hostID != machineID || r.store == nil {
		return false
	}
	credential, err := r.store.FindHostCredential(req.Context(), auth.TokenHash(authentication.token))
	return err == nil && credential.Host.ID == machineID
}
func (r *Relay) reject(s *socket, code, message string) {
	if !s.jsonAndClose(protocol.Error(code, message), websocket.ClosePolicyViolation, code) {
		s.shutdown(websocket.ClosePolicyViolation, code)
	}
}
func first(s *socket, timeout time.Duration) (int, []byte, error) {
	_ = s.conn.SetReadDeadline(time.Now().Add(timeout))
	kind, data, err := s.conn.ReadMessage()
	_ = s.conn.SetReadDeadline(time.Now().Add(2 * s.pingEvery))
	return kind, data, err
}
func (r *Relay) control(w http.ResponseWriter, req *http.Request) {
	authentication, ok := r.machineAuthentication(req)
	if !ok {
		rejectHTTP(w, http.StatusUnauthorized)
		return
	}
	s, ip, ok := r.upgrade(w, req, false)
	if !ok {
		return
	}
	opening := true
	defer func() {
		if opening {
			r.finishIP(ip)
		}
		r.untrack(s)
		if !s.gracefulClose(websocket.CloseNormalClosure, "closed") {
			s.shutdown(websocket.CloseNormalClosure, "closed")
		}
	}()
	kind, data, err := first(s, r.opts.FirstMessageTimeout)
	r.finishIP(ip)
	opening = false
	if err != nil {
		return
	}
	open, err := protocol.ParseControlRegister(data)
	if kind != websocket.TextMessage || err != nil {
		r.reject(s, protocol.BadMessage, "invalid control opening message")
		return
	}
	r.authGate.Lock()
	gateHeld := true
	defer func() {
		if gateHeld {
			r.authGate.Unlock()
		}
	}()
	if !r.validateDynamicHost(req, authentication, open.MachineID) {
		r.reject(s, protocol.Unauthorized, "invalid credentials")
		return
	}
	epoch := newID()
	session := &controlSession{socket: s, epoch: epoch}
	r.mu.Lock()
	previous := r.controls[open.MachineID]
	r.controls[open.MachineID] = session
	stale := make([]string, 0)
	if previous != nil {
		for id, t := range r.tunnels {
			if t.machineID == open.MachineID && t.epoch == previous.epoch && !t.ready {
				stale = append(stale, id)
			}
		}
	}
	r.mu.Unlock()
	if err = r.store.TouchHostCredential(req.Context(), auth.TokenHash(authentication.token), time.Now().Unix()); err != nil {
		r.mu.Lock()
		if r.controls[open.MachineID] == session {
			delete(r.controls, open.MachineID)
		}
		r.mu.Unlock()
		r.reject(s, protocol.Unauthorized, "invalid credentials")
		return
	}
	gateHeld = false
	r.authGate.Unlock()
	if previous != nil && previous.socket != s {
		previous.socket.shutdown(websocket.CloseServiceRestart, "replaced")
	}
	for _, id := range stale {
		r.failTunnel(id, protocol.MachineOffline, "control session replaced")
	}
	if !s.json(protocol.ControlReady(epoch)) {
		return
	}
	defer func() {
		r.mu.Lock()
		if r.controls[open.MachineID] == session {
			delete(r.controls, open.MachineID)
		}
		r.mu.Unlock()
	}()
	if _, _, err = s.conn.ReadMessage(); err == nil {
		s.shutdown(websocket.CloseProtocolError, "unexpected control message")
	}
}
func (r *Relay) web(w http.ResponseWriter, req *http.Request) {
	if origin := req.Header.Get("Origin"); origin != "" {
		if _, ok := r.opts.AllowedOrigins[origin]; !ok {
			rejectHTTP(w, http.StatusForbidden)
			return
		}
	}
	s, ip, ok := r.upgrade(w, req, true)
	if !ok {
		return
	}
	ipOpening := true
	webPending := true
	var ownedTunnel *tunnel
	defer func() {
		if ipOpening {
			r.finishIP(ip)
		}
		if webPending {
			r.finishWeb()
		} else if ownedTunnel != nil {
			r.finishTunnelPending(ownedTunnel)
		}
		r.untrack(s)
		r.dropBySocket(s, websocket.CloseNormalClosure, "peer closed")
		if !s.gracefulClose(websocket.CloseNormalClosure, "closed") {
			s.shutdown(websocket.CloseNormalClosure, "closed")
		}
	}()
	kind, data, err := first(s, r.opts.FirstMessageTimeout)
	r.finishIP(ip)
	ipOpening = false
	if err != nil {
		return
	}
	open, err := protocol.ParseTunnelOpen(data)
	if kind != websocket.TextMessage || err != nil {
		r.reject(s, protocol.BadMessage, "invalid tunnel opening message")
		return
	}
	if !strings.HasPrefix(open.Token, "lay_s1_") {
		r.reject(s, protocol.Unauthorized, "invalid credentials")
		return
	}
	var accountSessionID int64
	r.authGate.Lock()
	gateHeld := true
	defer func() {
		if gateHeld {
			r.authGate.Unlock()
		}
	}()
	if r.store == nil {
		r.reject(s, protocol.Unauthorized, "invalid credentials")
		return
	}
	accountSession, accountErr := r.store.FindAccountSession(req.Context(), auth.TokenHash(open.Token), time.Now().Unix())
	if accountErr != nil {
		r.reject(s, protocol.Unauthorized, "invalid credentials")
		return
	}
	if _, hostErr := r.store.FindOwnedHost(req.Context(), accountSession.User.ID, open.MachineID); hostErr != nil {
		r.reject(s, protocol.Unauthorized, "invalid credentials")
		return
	}
	accountSessionID = accountSession.ID
	r.mu.Lock()
	control := r.controls[open.MachineID]
	count := 0
	for _, t := range r.tunnels {
		if t.machineID == open.MachineID {
			count++
		}
	}
	if control == nil {
		r.mu.Unlock()
		r.reject(s, protocol.MachineOffline, "machine is offline")
		return
	}
	if count >= r.opts.MaxTunnelsPerMachine {
		r.mu.Unlock()
		r.reject(s, protocol.TunnelLimit, "tunnel limit reached")
		return
	}
	id := newID()
	t := &tunnel{id: id, machineID: open.MachineID, epoch: control.epoch, capability: newID(), accountSessionID: accountSessionID, web: s, pending: true}
	r.tunnels[id] = t
	ownedTunnel = t
	webPending = false
	t.timer = time.AfterFunc(r.opts.DataOpenTimeout, func() { r.failTunnel(id, protocol.Timeout, "data connection timeout") })
	r.mu.Unlock()
	gateHeld = false
	r.authGate.Unlock()
	if !control.socket.json(protocol.TunnelRequest{Type: "tunnel.request", Version: protocol.Version, TunnelID: id, Epoch: t.epoch, Capability: t.capability}) {
		r.failTunnel(id, protocol.MachineOffline, "machine is offline")
		return
	}
	for {
		kind, data, err = s.conn.ReadMessage()
		if err != nil {
			return
		}
		r.mu.Lock()
		current := r.tunnels[id]
		ready := current == t && t.ready
		target := t.data
		r.mu.Unlock()
		if !ready || target == nil {
			if !s.gracefulClose(websocket.CloseProtocolError, "message before tunnel.ready") {
				s.shutdown(websocket.CloseProtocolError, "message before tunnel.ready")
			}
			return
		}
		if !target.enqueue(kind, data) {
			r.dropTunnel(id, websocket.CloseTryAgainLater, "backpressure limit")
			return
		}
	}
}
func (r *Relay) data(w http.ResponseWriter, req *http.Request) {
	authentication, ok := r.machineAuthentication(req)
	if !ok {
		rejectHTTP(w, http.StatusUnauthorized)
		return
	}
	s, ip, ok := r.upgrade(w, req, false)
	if !ok {
		return
	}
	opening := true
	defer func() {
		if opening {
			r.finishIP(ip)
		}
		r.untrack(s)
		r.dropBySocket(s, websocket.CloseNormalClosure, "peer closed")
		if !s.gracefulClose(websocket.CloseNormalClosure, "closed") {
			s.shutdown(websocket.CloseNormalClosure, "closed")
		}
	}()
	kind, data, err := first(s, r.opts.DataOpenTimeout)
	r.finishIP(ip)
	opening = false
	if err != nil {
		return
	}
	open, err := protocol.ParseDataOpen(data)
	if kind != websocket.TextMessage || err != nil {
		r.reject(s, protocol.BadMessage, "invalid data opening message")
		return
	}
	r.authGate.Lock()
	gateHeld := true
	defer func() {
		if gateHeld {
			r.authGate.Unlock()
		}
	}()
	if !r.validateDynamicHost(req, authentication, open.MachineID) {
		r.reject(s, protocol.Unauthorized, "invalid credentials")
		return
	}
	r.mu.Lock()
	t := r.tunnels[open.TunnelID]
	currentControl := r.controls[open.MachineID]
	if t == nil || t.machineID != open.MachineID || t.data != nil || currentControl == nil || t.epoch != currentControl.epoch || open.Epoch != t.epoch || open.Capability != t.capability {
		r.mu.Unlock()
		r.reject(s, protocol.TunnelNotFound, "tunnel not found")
		return
	}
	t.data = s
	t.ready = true
	if t.timer != nil {
		t.timer.Stop()
	}
	r.mu.Unlock()
	if err = r.store.TouchHostCredential(req.Context(), auth.TokenHash(authentication.token), time.Now().Unix()); err != nil {
		r.dropTunnel(open.TunnelID, websocket.ClosePolicyViolation, "credentials revoked")
		return
	}
	gateHeld = false
	r.authGate.Unlock()
	if !s.json(protocol.DataReady(open.TunnelID)) || !t.web.json(protocol.TunnelReady(open.TunnelID)) {
		r.dropTunnel(open.TunnelID, websocket.CloseTryAgainLater, "backpressure limit")
		return
	}
	r.finishTunnelPending(t)
	for {
		kind, data, err = s.conn.ReadMessage()
		if err != nil {
			return
		}
		if !t.web.enqueue(kind, data) {
			r.dropTunnel(open.TunnelID, websocket.CloseTryAgainLater, "backpressure limit")
			return
		}
	}
}
func (r *Relay) failTunnel(id, code, message string) {
	r.mu.Lock()
	t := r.tunnels[id]
	if t != nil {
		delete(r.tunnels, id)
		t.done = true
	}
	r.mu.Unlock()
	if t != nil {
		r.finishTunnelPending(t)
		r.reject(t.web, code, message)
		if t.data != nil {
			t.data.shutdown(websocket.ClosePolicyViolation, code)
		}
	}
}
func (r *Relay) dropTunnel(id string, closeCode int, reason string) {
	r.mu.Lock()
	t := r.tunnels[id]
	if t != nil {
		delete(r.tunnels, id)
		t.done = true
		if t.timer != nil {
			t.timer.Stop()
		}
	}
	r.mu.Unlock()
	if t != nil {
		r.finishTunnelPending(t)
		if !t.web.gracefulClose(closeCode, reason) {
			t.web.shutdown(closeCode, reason)
		}
		if t.data != nil && !t.data.gracefulClose(closeCode, reason) {
			t.data.shutdown(closeCode, reason)
		}
	}
}
func (r *Relay) dropBySocket(s *socket, code int, reason string) {
	r.mu.Lock()
	id := ""
	for key, t := range r.tunnels {
		if t.web == s || t.data == s {
			id = key
			break
		}
	}
	r.mu.Unlock()
	if id != "" {
		r.dropTunnel(id, code, reason)
	}
}

func (r *Relay) closeAccountSessionTunnels(sessionID int64, reason string) {
	r.mu.Lock()
	ids := make([]string, 0)
	for id, tunnel := range r.tunnels {
		if tunnel.accountSessionID == sessionID {
			ids = append(ids, id)
		}
	}
	r.mu.Unlock()
	for _, id := range ids {
		r.dropTunnel(id, websocket.ClosePolicyViolation, reason)
	}
}

func (r *Relay) closeDynamicHost(hostID, reason string) {
	r.mu.Lock()
	var control *socket
	if session := r.controls[hostID]; session != nil {
		control = session.socket
		delete(r.controls, hostID)
	}
	ids := make([]string, 0)
	for id, tunnel := range r.tunnels {
		if tunnel.machineID == hostID {
			ids = append(ids, id)
		}
	}
	r.mu.Unlock()
	if control != nil {
		control.shutdown(websocket.ClosePolicyViolation, reason)
	}
	for _, id := range ids {
		r.dropTunnel(id, websocket.ClosePolicyViolation, reason)
	}
}
func newID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b[:])
}

func OptionsFromEnv(getenv func(string) string) (Options, error) {
	integer := func(name string, fallback int) (int, error) {
		raw := getenv(name)
		if raw == "" {
			return fallback, nil
		}
		v, e := strconv.Atoi(raw)
		if e != nil || v < 0 {
			return 0, fmt.Errorf("invalid %s", name)
		}
		return v, nil
	}
	port, err := integer("PORT", 8080)
	if err != nil {
		return Options{}, err
	}
	tunnels, err := integer("MAX_TUNNELS_PER_MACHINE", 10)
	if err != nil {
		return Options{}, err
	}
	buffered, err := integer("MAX_BUFFERED_BYTES", 262144)
	if err != nil {
		return Options{}, err
	}
	globalBuffered, err := integer("MAX_GLOBAL_BUFFERED_BYTES", 16777216)
	if err != nil {
		return Options{}, err
	}
	total, err := integer("MAX_TOTAL_SOCKETS", 128)
	if err != nil {
		return Options{}, err
	}
	pending, err := integer("MAX_PENDING_WEB", 128)
	if err != nil {
		return Options{}, err
	}
	perIP, err := integer("MAX_PENDING_PER_IP", 0)
	if err != nil {
		return Options{}, err
	}
	origins := make(map[string]struct{})
	for _, origin := range strings.Split(getenv("ALLOWED_ORIGINS"), ",") {
		if origin = strings.TrimSpace(origin); origin != "" {
			origins[origin] = struct{}{}
		}
	}
	host := getenv("HOST")
	if host == "" {
		host = "0.0.0.0"
	}
	dbPath := strings.TrimSpace(getenv("LAY_DB_PATH"))
	adminUsername := strings.TrimSpace(getenv("BOOTSTRAP_ADMIN_USERNAME"))
	adminHash := strings.TrimSpace(getenv("BOOTSTRAP_ADMIN_PASSWORD_HASH"))
	if dbPath == "" || adminUsername == "" || adminHash == "" {
		return Options{}, errors.New("LAY_DB_PATH, BOOTSTRAP_ADMIN_USERNAME and BOOTSTRAP_ADMIN_PASSWORD_HASH are required")
	}
	publicEndpoint := strings.TrimRight(strings.TrimSpace(getenv("PUBLIC_RELAY_ENDPOINT")), "/")
	if publicEndpoint == "" {
		return Options{}, errors.New("PUBLIC_RELAY_ENDPOINT is required")
	}
	return Options{Host: host, Port: port, AllowedOrigins: origins, MaxTunnelsPerMachine: tunnels, MaxBufferedBytes: buffered, MaxGlobalBufferedBytes: globalBuffered, MaxTotalSockets: total, MaxPendingWeb: pending, MaxPendingPerIP: perIP, DBPath: dbPath, BootstrapAdminUsername: adminUsername, BootstrapAdminHash: adminHash, PublicRelayEndpoint: publicEndpoint}, nil
}
