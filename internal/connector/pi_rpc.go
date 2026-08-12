package connector

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"regexp"
	"sort"
	"strings"
	"time"
)

const (
	piRPCMaxLine      = 768 * 1024
	piModelsMaxOutput = 1 << 20
	piModelsTimeout   = 10 * time.Second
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
