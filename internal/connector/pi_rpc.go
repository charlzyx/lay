package connector

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"sync"
	"time"
)

const (
	piRPCMaxLine        = 768 * 1024
	piPromptMaxLen      = 128 * 1024
	piPromptMaxImages   = 2
	piPromptImageMaxLen = 256 * 1024
)

type bridgeError struct {
	Type    string `json:"type"`
	Code    string `json:"code"`
	Message string `json:"message"`
}

type bridgeProcessExit struct {
	Type        string `json:"type"`
	ExitCode    int    `json:"exitCode"`
	Recoverable bool   `json:"recoverable"`
}

type piImage struct {
	Type     string `json:"type"`
	Data     string `json:"data"`
	MIMEType string `json:"mimeType"`
}

type piCommand struct {
	ID      json.RawMessage `json:"id,omitempty"`
	Type    string          `json:"type"`
	Message *string         `json:"message,omitempty"`
	Images  []piImage       `json:"images,omitempty"`
}

func parsePiCommand(data []byte) ([]byte, error) {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var command piCommand
	if err := decoder.Decode(&command); err != nil {
		return nil, errors.New("command must be a valid JSON object")
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return nil, errors.New("command must contain exactly one JSON object")
	}
	if len(command.ID) > 0 {
		var id any
		if json.Unmarshal(command.ID, &id) != nil {
			return nil, errors.New("invalid command id")
		}
		switch id.(type) {
		case string, float64:
		default:
			return nil, errors.New("command id must be a string or number")
		}
	}
	switch command.Type {
	case "prompt":
		if command.Message == nil || strings.TrimSpace(*command.Message) == "" || len(*command.Message) > piPromptMaxLen {
			return nil, errors.New("prompt message must be non-empty and within the size limit")
		}
		if len(command.Images) > piPromptMaxImages {
			return nil, errors.New("prompt has too many images")
		}
		for _, image := range command.Images {
			if image.Type != "image" || image.Data == "" || len(image.Data) > piPromptImageMaxLen || !strings.HasPrefix(image.MIMEType, "image/") {
				return nil, errors.New("prompt images must contain bounded image data and an image MIME type")
			}
			if _, err := base64.StdEncoding.DecodeString(image.Data); err != nil {
				return nil, errors.New("prompt images must contain base64 data")
			}
		}
	case "abort", "get_state", "get_messages":
		if command.Message != nil || len(command.Images) > 0 {
			return nil, errors.New("unexpected command fields")
		}
	default:
		return nil, errors.New("command is not allowed")
	}
	return json.Marshal(command)
}

type lfJSONReader struct {
	r       io.Reader
	buffer  []byte
	maxLine int
}

func newLFJSONReader(r io.Reader, maxLine int) *lfJSONReader {
	return &lfJSONReader{r: r, maxLine: maxLine}
}

func (r *lfJSONReader) next() ([]byte, error) {
	chunk := make([]byte, 32*1024)
	for {
		if index := bytes.IndexByte(r.buffer, '\n'); index >= 0 {
			if index > r.maxLine {
				return nil, errors.New("RPC line exceeds limit")
			}
			line := append([]byte(nil), r.buffer[:index]...)
			r.buffer = r.buffer[index+1:]
			line = bytes.TrimSuffix(line, []byte{'\r'})
			if !json.Valid(line) {
				return nil, errors.New("RPC output is invalid JSON")
			}
			return line, nil
		}
		if len(r.buffer) > r.maxLine {
			return nil, errors.New("RPC line exceeds limit")
		}
		n, err := r.r.Read(chunk)
		if n > 0 {
			r.buffer = append(r.buffer, chunk[:n]...)
			continue
		}
		if err != nil {
			if errors.Is(err, io.EOF) && len(r.buffer) > 0 {
				if len(r.buffer) > r.maxLine {
					return nil, errors.New("RPC line exceeds limit")
				}
				line := bytes.TrimSuffix(append([]byte(nil), r.buffer...), []byte{'\r'})
				r.buffer = nil
				if !json.Valid(line) {
					return nil, errors.New("RPC output is invalid JSON")
				}
				return line, nil
			}
			return nil, err
		}
	}
}

func minimalPiEnv(getenv func(string) string) []string {
	env := []string{"PI_SKIP_VERSION_CHECK=1"}
	for _, key := range []string{"HOME", "PATH", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "PI_CODING_AGENT_DIR", "DEEPSEEK_API_KEY"} {
		if value := getenv(key); value != "" {
			env = append(env, key+"="+value)
		}
	}
	return env
}

type piProcess struct {
	cmd       *exec.Cmd
	stdin     io.WriteCloser
	stdout    io.ReadCloser
	waitDone  chan struct{}
	waitErr   error
	writeMu   sync.Mutex
	closeOnce sync.Once
}

func piRPCArgs(model, sessionID string) []string {
	args := []string{"--mode", "rpc", "--no-tools", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--no-approve"}
	if model != "" {
		args = append(args, "--model", model)
	}
	if sessionID != "" {
		args = append(args, "--session-id", sessionID)
	}
	return args
}

func startPiProcess(ctx context.Context, executable, cwd, model, sessionID string) (*piProcess, error) {
	cmd := exec.CommandContext(ctx, executable, piRPCArgs(model, sessionID)...)
	cmd.Dir = cwd
	cmd.Env = minimalPiEnv(os.Getenv)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	cmd.Stderr = io.Discard
	if err = cmd.Start(); err != nil {
		return nil, err
	}
	process := &piProcess{cmd: cmd, stdin: stdin, stdout: stdout, waitDone: make(chan struct{})}
	go func() {
		process.waitErr = cmd.Wait()
		close(process.waitDone)
	}()
	return process, nil
}

func (p *piProcess) writeJSON(data []byte) error {
	p.writeMu.Lock()
	defer p.writeMu.Unlock()
	if _, err := p.stdin.Write(data); err != nil {
		return err
	}
	_, err := p.stdin.Write([]byte{'\n'})
	return err
}

func (p *piProcess) close() {
	p.closeOnce.Do(func() {
		abort, _ := json.Marshal(piCommand{Type: "abort"})
		_ = p.writeJSON(abort)
		_ = p.stdin.Close()
		select {
		case <-p.waitDone:
			return
		case <-time.After(500 * time.Millisecond):
		}
		if p.cmd.Process != nil {
			if runtime.GOOS == "windows" {
				_ = p.cmd.Process.Kill()
			} else {
				_ = p.cmd.Process.Signal(os.Interrupt)
			}
		}
		select {
		case <-p.waitDone:
			return
		case <-time.After(500 * time.Millisecond):
		}
		if p.cmd.Process != nil {
			_ = p.cmd.Process.Kill()
		}
		<-p.waitDone
	})
}

func exitCode(err error) int {
	if err == nil {
		return 0
	}
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		return exitErr.ExitCode()
	}
	return -1
}
