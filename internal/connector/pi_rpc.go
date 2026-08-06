package connector

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	piRPCMaxLine        = 768 * 1024
	piPromptMaxLen      = 128 * 1024
	piPromptMaxImages   = 2
	piPromptImageMaxLen = 256 * 1024
	piControlMaxLen     = 128 * 1024
	piModelsMaxOutput   = 1 << 20
	piModelsTimeout     = 10 * time.Second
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
	ID                 json.RawMessage `json:"id,omitempty"`
	Type               string          `json:"type"`
	Message            *string         `json:"message,omitempty"`
	Images             []piImage       `json:"images,omitempty"`
	StreamingBehavior  string          `json:"streamingBehavior,omitempty"`
	Provider           string          `json:"provider,omitempty"`
	ModelID            string          `json:"modelId,omitempty"`
	Level              string          `json:"level,omitempty"`
	CustomInstructions string          `json:"customInstructions,omitempty"`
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
		if command.Provider != "" || command.ModelID != "" || command.Level != "" || command.CustomInstructions != "" {
			return nil, errors.New("unexpected command fields")
		}
		if command.StreamingBehavior != "" && command.StreamingBehavior != "steer" && command.StreamingBehavior != "followUp" {
			return nil, errors.New("streamingBehavior must be steer or followUp")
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
	case "set_model":
		if command.Message != nil || len(command.Images) > 0 || command.Level != "" || command.CustomInstructions != "" || !validControlValue(command.Provider) || !validControlValue(command.ModelID) {
			return nil, errors.New("set_model requires bounded provider and modelId")
		}
	case "set_thinking_level":
		if command.Message != nil || len(command.Images) > 0 || command.Provider != "" || command.ModelID != "" || command.CustomInstructions != "" || !validThinkingLevel(command.Level) {
			return nil, errors.New("set_thinking_level requires a valid level")
		}
	case "compact":
		if command.Message != nil || len(command.Images) > 0 || command.Provider != "" || command.ModelID != "" || command.Level != "" || len(command.CustomInstructions) > piControlMaxLen {
			return nil, errors.New("compact has invalid fields")
		}
	case "abort", "get_state", "get_messages", "get_available_models", "get_available_thinking_levels", "get_session_stats":
		if command.Message != nil || len(command.Images) > 0 || command.Provider != "" || command.ModelID != "" || command.Level != "" || command.CustomInstructions != "" {
			return nil, errors.New("unexpected command fields")
		}
	default:
		return nil, errors.New("command is not allowed")
	}
	return json.Marshal(command)
}

func validControlValue(value string) bool {
	return value != "" && len(value) <= 256 && strings.TrimSpace(value) == value
}

func validThinkingLevel(value string) bool {
	switch value {
	case "off", "minimal", "low", "medium", "high", "xhigh", "max":
		return true
	default:
		return false
	}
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

func piRuntimeEnv(environ []string) []string {
	blocked := map[string]struct{}{
		"MACHINE_TOKEN": {},
		"RELAY_URL":     {},
		"LOG_MESSAGES":  {},
	}
	env := make([]string, 0, len(environ)+1)
	for _, entry := range environ {
		key, _, found := strings.Cut(entry, "=")
		if found {
			if _, denied := blocked[key]; denied {
				continue
			}
		}
		env = append(env, entry)
	}
	return append(env, "PI_SKIP_VERSION_CHECK=1")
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

func piRPCArgs(model, sessionID, thinkingLevel, appendSystemPrompt string) []string {
	args := []string{"--mode", "rpc", "--approve"}
	if model != "" {
		args = append(args, "--model", model)
	}
	if thinkingLevel != "" {
		args = append(args, "--thinking", thinkingLevel)
	}
	if sessionID != "" {
		args = append(args, "--session-id", sessionID)
	}
	if appendSystemPrompt != "" {
		args = append(args, "--append-system-prompt", appendSystemPrompt)
	}
	return args
}

func startPiProcess(ctx context.Context, executable, cwd, model, sessionID, thinkingLevel, appendSystemPrompt string) (*piProcess, error) {
	cmd := exec.CommandContext(ctx, executable, piRPCArgs(model, sessionID, thinkingLevel, appendSystemPrompt)...)
	cmd.Dir = cwd
	cmd.Env = piRuntimeEnv(os.Environ())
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

type modelOption struct {
	Provider      string `json:"provider"`
	ID            string `json:"id"`
	ContextWindow int    `json:"contextWindow"`
	Reasoning     bool   `json:"reasoning"`
}

var modelTokenPattern = regexp.MustCompile(`(?i)([a-z0-9][a-z0-9._-]*)/([a-z0-9][a-z0-9._:-]*)`)
var contextWindowPattern = regexp.MustCompile(`(?i)(?:context(?:\s+window)?\s*[:=]?\s*|\()([0-9]+(?:\.[0-9]+)?)\s*([km]?)\s*(?:tokens?)?`)

var compactContextTokenPattern = regexp.MustCompile(`(?i)^([0-9]+(?:\.[0-9]+)?)([km])$`)

func listPiModels(ctx context.Context, executable string) ([]modelOption, error) {
	ctx, cancel := context.WithTimeout(ctx, piModelsTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, executable, "--list-models")
	cmd.Env = piRuntimeEnv(os.Environ())
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, fmt.Errorf("open Pi model output: %w", err)
	}
	cmd.Stderr = io.Discard
	if err = cmd.Start(); err != nil {
		return nil, fmt.Errorf("start Pi model listing: %w", err)
	}
	output, readErr := io.ReadAll(io.LimitReader(stdout, piModelsMaxOutput+1))
	waitErr := cmd.Wait()
	if len(output) > piModelsMaxOutput {
		return nil, errors.New("Pi model listing exceeds size limit")
	}
	if readErr != nil {
		return nil, fmt.Errorf("read Pi model listing: %w", readErr)
	}
	if ctx.Err() != nil {
		return nil, errors.New("Pi model listing timed out")
	}
	if waitErr != nil {
		return nil, fmt.Errorf("Pi model listing failed: %w", waitErr)
	}
	models := parsePiModelList(string(output))
	if len(models) == 0 {
		return nil, errors.New("Pi model listing contains no models")
	}
	return models, nil
}

func parsePiModelList(output string) []modelOption {
	models := make(map[string]modelOption)
	for _, line := range strings.Split(output, "\n") {
		match := modelTokenPattern.FindStringSubmatch(line)
		provider, id := "", ""
		if len(match) != 0 {
			provider, id = match[1], match[2]
		} else {
			fields := strings.Fields(line)
			if len(fields) >= 3 && fields[0] != "provider" && fields[1] != "model" {
				provider, id = fields[0], fields[1]
			}
		}
		if !validControlValue(provider) || !validControlValue(id) {
			continue
		}
		model := modelOption{Provider: provider, ID: id, Reasoning: strings.Contains(strings.ToLower(line), "yes") || strings.Contains(strings.ToLower(line), "reasoning")}
		if context := contextWindowPattern.FindStringSubmatch(line); len(context) == 3 {
			model.ContextWindow = parseContextWindow(context[1], context[2])
		} else {
			fields := strings.Fields(line)
			if len(fields) >= 3 {
				model.ContextWindow = parseContextToken(fields[2])
			}
		}
		models[model.Provider+"/"+model.ID] = model
	}
	result := make([]modelOption, 0, len(models))
	for _, model := range models {
		result = append(result, model)
	}
	sort.Slice(result, func(i, j int) bool {
		return result[i].Provider+"/"+result[i].ID < result[j].Provider+"/"+result[j].ID
	})
	return result
}

func parseContextWindow(value, suffix string) int {
	var window float64
	if _, err := fmt.Sscan(value, &window); err != nil {
		return 0
	}
	switch strings.ToLower(suffix) {
	case "k":
		window *= 1000
	case "m":
		window *= 1000000
	}
	if window > float64(^uint(0)>>1) {
		return 0
	}
	return int(window)
}

func parseContextToken(value string) int {
	match := compactContextTokenPattern.FindStringSubmatch(value)
	if len(match) != 3 {
		return 0
	}
	return parseContextWindow(match[1], match[2])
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
