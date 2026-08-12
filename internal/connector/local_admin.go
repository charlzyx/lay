package connector

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const localBodyLimit = 8 * 1024

func isLoopbackHost(host string) bool {
	host = strings.TrimSpace(strings.ToLower(host))
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func (c *Connector) startLocalServer() error {
	listener, err := net.Listen("tcp", net.JoinHostPort(c.opts.LocalHost, strconv.Itoa(c.opts.LocalPort)))
	if err != nil {
		return err
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/", c.localPage)
	mux.HandleFunc("/api/status", c.localStatus)
	mux.HandleFunc("/api/projects", c.localProjects)
	mux.HandleFunc("/api/projects/", c.localProject)
	mux.HandleFunc("/api/sessions/", c.localSession)
	server := &http.Server{Handler: localOnly(mux), ReadHeaderTimeout: 5 * time.Second}
	c.mu.Lock()
	if c.cancel == nil {
		c.mu.Unlock()
		_ = listener.Close()
		return errors.New("Host is not running")
	}
	c.localServer = server
	c.localListener = listener
	c.mu.Unlock()
	c.wg.Add(1)
	go func() {
		defer c.wg.Done()
		_ = server.Serve(listener)
	}()
	return nil
}

func localOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		host, _, err := net.SplitHostPort(req.RemoteAddr)
		if err != nil || !net.ParseIP(host).IsLoopback() {
			http.Error(w, "loopback only", http.StatusForbidden)
			return
		}
		if isLocalMutation(req) && !validLocalMutation(w, req) {
			return
		}
		next.ServeHTTP(w, req)
	})
}

func isLocalMutation(req *http.Request) bool {
	return req.Method == http.MethodPost || req.Method == http.MethodPut || req.Method == http.MethodDelete
}

func validLocalMutation(w http.ResponseWriter, req *http.Request) bool {
	for _, header := range []string{"Origin", "Referer"} {
		value := strings.TrimSpace(req.Header.Get(header))
		if value == "" {
			continue
		}
		parsed, err := url.Parse(value)
		if err != nil || !sameLocalOrigin(req, parsed) {
			localError(w, http.StatusForbidden, "Origin or Referer must match this loopback admin origin")
			return false
		}
	}
	mediaType := strings.TrimSpace(strings.SplitN(req.Header.Get("Content-Type"), ";", 2)[0])
	if !strings.EqualFold(mediaType, "application/json") {
		localError(w, http.StatusUnsupportedMediaType, "mutation requests require Content-Type: application/json")
		return false
	}
	return true
}

func sameLocalOrigin(req *http.Request, origin *url.URL) bool {
	if origin == nil || (origin.Scheme != "http" && origin.Scheme != "https") || origin.User != nil || origin.Host == "" {
		return false
	}
	host, _, err := net.SplitHostPort(origin.Host)
	if err != nil {
		host = origin.Hostname()
	}
	return isLoopbackHost(host) && strings.EqualFold(origin.Host, req.Host)
}

func (c *Connector) LocalAddress() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.localListener == nil {
		return ""
	}
	return "http://" + c.localListener.Addr().String()
}

func localJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func localError(w http.ResponseWriter, status int, message string) {
	localJSON(w, status, map[string]string{"error": message})
}

func decodeLocal(w http.ResponseWriter, req *http.Request, value any) bool {
	req.Body = http.MaxBytesReader(w, req.Body, localBodyLimit)
	decoder := json.NewDecoder(req.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(value); err != nil {
		localError(w, http.StatusBadRequest, "invalid JSON body")
		return false
	}
	return true
}

func (c *Connector) localPage(w http.ResponseWriter, req *http.Request) {
	if req.URL.Path != "/" {
		http.NotFound(w, req)
		return
	}
	if req.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	nonceBytes := make([]byte, 16)
	if _, err := rand.Read(nonceBytes); err != nil {
		http.Error(w, "unable to initialize admin page", http.StatusInternalServerError)
		return
	}
	nonce := base64.RawStdEncoding.EncodeToString(nonceBytes)
	w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'nonce-"+nonce+"'; connect-src 'self'")
	_, _ = w.Write([]byte(strings.Replace(localAdminHTML, "__LOCAL_ADMIN_NONCE__", nonce, 1)))
}

func (c *Connector) localStatus(w http.ResponseWriter, req *http.Request) {
	if req.Method != http.MethodGet {
		localError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	c.mu.Lock()
	online := c.control != nil
	tunnels := len(c.data)
	c.mu.Unlock()
	localJSON(w, http.StatusOK, map[string]any{
		"hostId": c.opts.MachineID, "relay": c.opts.RelayURL, "online": online,
		"adapter": c.opts.Adapter, "model": c.opts.PiModel, "tunnels": tunnels,
	})
}

func (c *Connector) localProjects(w http.ResponseWriter, req *http.Request) {
	if c.piSessions == nil {
		localError(w, http.StatusNotFound, "Pi adapter is not enabled")
		return
	}
	switch req.Method {
	case http.MethodGet:
		localJSON(w, http.StatusOK, map[string]any{"projects": c.piSessions.listProjects()})
	case http.MethodPost:
		var input struct {
			Name      string `json:"name"`
			Directory string `json:"directory"`
		}
		if !decodeLocal(w, req, &input) {
			return
		}
		project, err := c.piSessions.addProject(input.Name, input.Directory)
		if err != nil {
			localError(w, http.StatusBadRequest, err.Error())
			return
		}
		localJSON(w, http.StatusCreated, map[string]any{"project": project})
	default:
		localError(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (c *Connector) localProject(w http.ResponseWriter, req *http.Request) {
	if c.piSessions == nil {
		localError(w, http.StatusNotFound, "Pi adapter is not enabled")
		return
	}
	parts := strings.Split(strings.TrimPrefix(req.URL.Path, "/api/projects/"), "/")
	projectID := parts[0]
	if projectID == "" {
		localError(w, http.StatusNotFound, "project not found")
		return
	}
	if len(parts) == 1 && req.Method == http.MethodDelete {
		if err := c.piSessions.removeProject(projectID); err != nil {
			localError(w, http.StatusBadRequest, err.Error())
			return
		}
		localJSON(w, http.StatusOK, map[string]bool{"ok": true})
		return
	}
	if len(parts) == 2 && parts[1] == "sessions" {
		switch req.Method {
		case http.MethodGet:
			sessions, err := c.piSessions.listSessions(projectID)
			if err != nil {
				localError(w, http.StatusNotFound, err.Error())
				return
			}
			localJSON(w, http.StatusOK, map[string]any{"sessions": sessions})
		case http.MethodPost:
			session, err := c.piSessions.createSession(projectID, "", "")
			if err != nil {
				localError(w, http.StatusBadRequest, err.Error())
				return
			}
			localJSON(w, http.StatusCreated, map[string]any{"session": session.info()})
		default:
			localError(w, http.StatusMethodNotAllowed, "method not allowed")
		}
		return
	}
	if len(parts) == 2 && parts[1] == "discovered-sessions" && req.Method == http.MethodGet {
		sessions, err := c.piSessions.discoverSessions(projectID)
		if err != nil {
			localError(w, http.StatusBadRequest, err.Error())
			return
		}
		localJSON(w, http.StatusOK, map[string]any{"sessions": sessions})
		return
	}
	if len(parts) == 2 && parts[1] == "import-session" && req.Method == http.MethodPost {
		var input struct {
			SessionID string `json:"sessionId"`
		}
		if !decodeLocal(w, req, &input) {
			return
		}
		session, err := c.piSessions.importSession(projectID, input.SessionID)
		if err != nil {
			localError(w, http.StatusBadRequest, err.Error())
			return
		}
		localJSON(w, http.StatusCreated, map[string]any{"session": session.info()})
		return
	}
	localError(w, http.StatusNotFound, "not found")
}

func (c *Connector) localSession(w http.ResponseWriter, req *http.Request) {
	if c.piSessions == nil {
		localError(w, http.StatusNotFound, "Pi adapter is not enabled")
		return
	}
	parts := strings.Split(strings.TrimPrefix(req.URL.Path, "/api/sessions/"), "/")
	if len(parts) != 2 || parts[0] == "" || req.Method != http.MethodPost {
		localError(w, http.StatusNotFound, "not found")
		return
	}
	session, ok := c.piSessions.get(parts[0])
	if !ok {
		localError(w, http.StatusNotFound, "session not found")
		return
	}
	switch parts[1] {
	case "stop":
		session.stop()
		localJSON(w, http.StatusOK, map[string]bool{"ok": true})
	case "resume":
		resumed, err := c.piSessions.resumeSession(parts[0])
		if err != nil {
			localError(w, http.StatusBadRequest, err.Error())
			return
		}
		localJSON(w, http.StatusOK, map[string]any{"session": resumed.info()})
	case "archive":
		if err := c.piSessions.archiveSession(parts[0]); err != nil {
			localError(w, http.StatusBadRequest, err.Error())
			return
		}
		localJSON(w, http.StatusOK, map[string]any{"session": session.info()})
	case "unarchive":
		if err := c.piSessions.unarchiveSession(parts[0]); err != nil {
			localError(w, http.StatusBadRequest, err.Error())
			return
		}
		localJSON(w, http.StatusOK, map[string]any{"session": session.info()})
	default:
		localError(w, http.StatusNotFound, "not found")
	}
}
