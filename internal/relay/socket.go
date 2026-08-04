package relay

import (
	"encoding/json"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

const socketWriteTimeout = 5 * time.Second

type byteBudget struct {
	mu   sync.Mutex
	max  int
	used int
}

func (b *byteBudget) reserve(n int) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if n < 0 || b.used+n > b.max {
		return false
	}
	b.used += n
	return true
}

func (b *byteBudget) release(n int) {
	b.mu.Lock()
	b.used -= n
	if b.used < 0 {
		panic("relay byte budget underflow")
	}
	b.mu.Unlock()
}

func (b *byteBudget) current() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.used
}

type frame struct {
	kind        int
	data        []byte
	closeCode   int
	closeReason string
	closeOnly   bool
}

type socket struct {
	conn      *websocket.Conn
	send      chan frame
	stop      chan struct{}
	maxBytes  int
	budget    *byteBudget
	mu        sync.Mutex
	queued    int
	closed    bool
	closeOnce sync.Once
	done      chan struct{}
	pingEvery time.Duration
}

func newSocket(conn *websocket.Conn, maxBytes int, budget *byteBudget, pingEvery time.Duration) *socket {
	s := &socket{
		conn: conn, send: make(chan frame, 64), stop: make(chan struct{}), maxBytes: maxBytes,
		budget: budget, done: make(chan struct{}), pingEvery: pingEvery,
	}
	conn.SetReadLimit(maxPayload)
	conn.SetPongHandler(func(string) error { return conn.SetReadDeadline(time.Now().Add(2 * pingEvery)) })
	go s.writer()
	return s
}

func (s *socket) writer() {
	ticker := time.NewTicker(s.pingEvery)
	defer ticker.Stop()
	defer func() {
		for {
			select {
			case f := <-s.send:
				s.release(len(f.data))
			default:
				close(s.done)
				return
			}
		}
	}()
	for {
		select {
		case <-s.stop:
			return
		case f := <-s.send:
			s.mu.Lock()
			closed := s.closed
			s.mu.Unlock()
			if closed {
				s.release(len(f.data))
				return
			}
			if !f.closeOnly {
				_ = s.conn.SetWriteDeadline(time.Now().Add(socketWriteTimeout))
				err := s.conn.WriteMessage(f.kind, f.data)
				s.release(len(f.data))
				if err != nil {
					s.shutdown(websocket.CloseGoingAway, "write failed")
					return
				}
			}
			if f.closeCode != 0 {
				_ = s.conn.SetWriteDeadline(time.Now().Add(time.Second))
				_ = s.conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(f.closeCode, f.closeReason), time.Now().Add(time.Second))
				s.shutdown(f.closeCode, f.closeReason)
				return
			}
		case <-ticker.C:
			_ = s.conn.SetWriteDeadline(time.Now().Add(socketWriteTimeout))
			if err := s.conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(socketWriteTimeout)); err != nil {
				s.shutdown(websocket.CloseGoingAway, "ping failed")
				return
			}
		}
	}
}

func (s *socket) release(n int) {
	s.mu.Lock()
	s.queued -= n
	s.mu.Unlock()
	if n > 0 {
		s.budget.release(n)
	}
}

func (s *socket) enqueueFrame(f frame) bool {
	copyData := append([]byte(nil), f.data...)
	f.data = copyData
	s.mu.Lock()
	if s.closed || s.queued+len(copyData) > s.maxBytes {
		s.mu.Unlock()
		return false
	}
	if len(copyData) > 0 && !s.budget.reserve(len(copyData)) {
		s.mu.Unlock()
		return false
	}
	s.queued += len(copyData)
	select {
	case s.send <- f:
		s.mu.Unlock()
		return true
	default:
		s.queued -= len(copyData)
		s.mu.Unlock()
		if len(copyData) > 0 {
			s.budget.release(len(copyData))
		}
		return false
	}
}

func (s *socket) enqueue(kind int, data []byte) bool {
	return s.enqueueFrame(frame{kind: kind, data: data})
}

func (s *socket) json(value any) bool {
	data, err := json.Marshal(value)
	return err == nil && s.enqueue(websocket.TextMessage, data)
}

func (s *socket) jsonAndClose(value any, code int, reason string) bool {
	data, err := json.Marshal(value)
	return err == nil && s.enqueueFrame(frame{kind: websocket.TextMessage, data: data, closeCode: code, closeReason: reason})
}

func (s *socket) gracefulClose(code int, reason string) bool {
	return s.enqueueFrame(frame{closeCode: code, closeReason: reason, closeOnly: true})
}

func (s *socket) shutdown(code int, reason string) {
	s.closeOnce.Do(func() {
		s.mu.Lock()
		s.closed = true
		close(s.stop)
		s.mu.Unlock()
		// websocket.Conn.Close may run concurrently with writes and immediately
		// interrupts a blocked writer. The writer owns all graceful close frames.
		_ = s.conn.Close()
	})
}
