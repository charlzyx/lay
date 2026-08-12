package connector

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"sync"
)

// acpProcessOptions describes a child ACP peer. argv is passed directly to
// exec.Command; it is never interpreted by a shell.
type acpProcessOptions struct {
	Argv      []string
	CWD       string
	Env       []string
	OnMessage func(acpMessage)
	OnExit    func(error)
}

type acpPendingResponse struct {
	result acpMessage
	err    error
}

// acpProcess is a small JSON-RPC peer for ACP's newline-delimited stdio
// transport. It deliberately contains no ACP method policy: callers decide
// what agent requests and notifications mean in OnMessage.
type acpProcess struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	stdout io.ReadCloser

	writeMu   sync.Mutex
	mu        sync.Mutex
	pending   map[string]chan acpPendingResponse
	closed    bool
	done      chan struct{}
	onMessage func(acpMessage)
	onExit    func(error)
	once      sync.Once
}

func newACPProcess(ctx context.Context, options acpProcessOptions) (*acpProcess, error) {
	if len(options.Argv) == 0 || options.Argv[0] == "" {
		return nil, errors.New("ACP executable is required")
	}
	cmd := exec.CommandContext(ctx, options.Argv[0], options.Argv[1:]...)
	cmd.Dir = options.CWD
	if options.Env != nil {
		cmd.Env = append([]string(nil), options.Env...)
	}
	cmd.Stderr = io.Discard
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, fmt.Errorf("open ACP stdin: %w", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, fmt.Errorf("open ACP stdout: %w", err)
	}
	if err = cmd.Start(); err != nil {
		_ = stdin.Close()
		_ = stdout.Close()
		return nil, err
	}
	p := &acpProcess{cmd: cmd, stdin: stdin, stdout: stdout, pending: make(map[string]chan acpPendingResponse), done: make(chan struct{}), onMessage: options.OnMessage, onExit: options.OnExit}
	go p.readLoop()
	return p, nil
}

// startACPProcess is kept as a compact seam for the session manager and tests.
func startACPProcess(ctx context.Context, argv []string, cwd string, env []string, onMessage func(acpMessage), onExit func(error)) (*acpProcess, error) {
	return newACPProcess(ctx, acpProcessOptions{Argv: argv, CWD: cwd, Env: env, OnMessage: onMessage, OnExit: onExit})
}

func (p *acpProcess) readLoop() {
	reader := newLFJSONReader(p.stdout, piRPCMaxLine)
	var readErr error
	for {
		line, err := reader.next()
		if err != nil {
			readErr = err
			break
		}
		var message acpMessage
		if err = json.Unmarshal(line, &message); err != nil {
			readErr = err
			break
		}
		if message.Method == "" && len(message.ID) > 0 {
			p.deliverResponse(message)
			continue
		}
		if p.onMessage != nil {
			p.onMessage(message)
		}
	}
	// Wait is intentionally performed by this goroutine. This makes the exit
	// callback deterministic and ensures all pending calls are failed together.
	waitErr := p.cmd.Wait()
	if waitErr != nil && readErr == nil {
		readErr = waitErr
	}
	p.finish(readErr)
}

func (p *acpProcess) deliverResponse(message acpMessage) {
	key := acpIDKey(message.ID)
	p.mu.Lock()
	ch := p.pending[key]
	if ch != nil {
		delete(p.pending, key)
	}
	onMessage := p.onMessage
	p.mu.Unlock()
	if ch != nil {
		ch <- acpPendingResponse{result: message}
	} else if onMessage != nil {
		// Responses to requests forwarded by the connector are not pending
		// locally, but still belong to the ACP peer conversation.
		onMessage(message)
	}
}

func (p *acpProcess) writeMessage(message acpMessage) error {
	data, err := json.Marshal(message)
	if err != nil {
		return err
	}
	if len(data) > piRPCMaxLine {
		return errors.New("ACP message exceeds line limit")
	}
	p.writeMu.Lock()
	defer p.writeMu.Unlock()
	p.mu.Lock()
	closed := p.closed
	p.mu.Unlock()
	if closed {
		return errors.New("ACP process is closed")
	}
	if _, err = p.stdin.Write(data); err != nil {
		return err
	}
	_, err = p.stdin.Write([]byte{'\n'})
	return err
}

func (p *acpProcess) request(ctx context.Context, id json.RawMessage, method string, params any) (acpMessage, error) {
	if len(id) == 0 || method == "" {
		return acpMessage{}, errors.New("ACP request requires id and method")
	}
	rawParams, err := json.Marshal(params)
	if err != nil {
		return acpMessage{}, err
	}
	ch := make(chan acpPendingResponse, 1)
	key := acpIDKey(id)
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return acpMessage{}, errors.New("ACP process is closed")
	}
	if _, exists := p.pending[key]; exists {
		p.mu.Unlock()
		return acpMessage{}, errors.New("duplicate ACP request id")
	}
	p.pending[key] = ch
	p.mu.Unlock()
	message := acpMessage{JSONRPC: "2.0", ID: append(json.RawMessage(nil), id...), Method: method, Params: rawParams}
	if err = p.writeMessage(message); err != nil {
		p.mu.Lock()
		delete(p.pending, key)
		p.mu.Unlock()
		return acpMessage{}, err
	}
	select {
	case response := <-ch:
		if response.err != nil {
			return acpMessage{}, response.err
		}
		if response.result.Error != nil {
			return response.result, fmt.Errorf("ACP error %d: %s %s", response.result.Error.Code, response.result.Error.Message, acpErrorDetails(response.result.Error))
		}
		return response.result, nil
	case <-ctx.Done():
		p.mu.Lock()
		delete(p.pending, key)
		p.mu.Unlock()
		return acpMessage{}, ctx.Err()
	case <-p.done:
		return acpMessage{}, errors.New("ACP process exited")
	}
}

func (p *acpProcess) notify(method string, params any) error {
	rawParams, err := json.Marshal(params)
	if err != nil {
		return err
	}
	return p.writeMessage(acpMessage{JSONRPC: "2.0", Method: method, Params: rawParams})
}

func (p *acpProcess) send(message acpMessage) error {
	return p.writeMessage(message)
}

func (p *acpProcess) sendRaw(data []byte) error {
	if len(data) > piRPCMaxLine {
		return errors.New("ACP message exceeds line limit")
	}
	p.writeMu.Lock()
	defer p.writeMu.Unlock()
	p.mu.Lock()
	closed := p.closed
	p.mu.Unlock()
	if closed {
		return errors.New("ACP process is closed")
	}
	if _, err := p.stdin.Write(data); err != nil {
		return err
	}
	_, err := p.stdin.Write([]byte{'\n'})
	return err
}

func (p *acpProcess) isClosed() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.closed
}

func (p *acpProcess) respond(id json.RawMessage, result any, rpcErr *acpError) error {
	raw, err := json.Marshal(result)
	if err != nil {
		return err
	}
	return p.writeMessage(acpMessage{JSONRPC: "2.0", ID: append(json.RawMessage(nil), id...), Result: raw, Error: rpcErr})
}

func (p *acpProcess) finish(err error) {
	p.once.Do(func() {
		p.mu.Lock()
		p.closed = true
		pending := p.pending
		p.pending = make(map[string]chan acpPendingResponse)
		p.mu.Unlock()
		for _, ch := range pending {
			ch <- acpPendingResponse{err: err}
		}
		if p.onExit != nil {
			p.onExit(err)
		}
		close(p.done)
	})
}

func (p *acpProcess) close() {
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return
	}
	p.mu.Unlock()
	_ = p.stdin.Close()
	_ = p.stdout.Close()
	if p.cmd.Process != nil {
		_ = p.cmd.Process.Kill()
	}
	// readLoop owns Wait and finish, which wakes pending requests and invokes
	// onExit exactly once after the child has actually exited.
	<-p.done
}

func acpIDKey(raw json.RawMessage) string {
	var value any
	if json.Unmarshal(raw, &value) != nil {
		return string(raw)
	}
	canonical, _ := json.Marshal(value)
	return string(canonical)
}
