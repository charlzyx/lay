package connector

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

func TestParsePiCommandAllowlist(t *testing.T) {
	valid := []string{
		`{"type":"prompt","message":"hello","id":"one"}`,
		`{"type":"prompt","message":"describe this","images":[{"type":"image","data":"aGVsbG8=","mimeType":"image/png"}]}`,
		`{"type":"abort"}`,
		`{"type":"get_state","id":2}`,
		`{"type":"get_messages","id":"history"}`,
		`{"type":"set_model","provider":"anthropic","modelId":"claude-sonnet"}`,
		`{"type":"get_available_models"}`,
		`{"type":"set_thinking_level","level":"high"}`,
		`{"type":"get_available_thinking_levels"}`,
		`{"type":"get_session_stats"}`,
		`{"type":"compact","customInstructions":"保留决定"}`,
	}
	for _, input := range valid {
		output, err := parsePiCommand([]byte(input))
		if err != nil || !json.Valid(output) {
			t.Fatalf("input=%s output=%s err=%v", input, output, err)
		}
	}
	invalid := []string{
		`{"type":"bash","command":"id"}`,
		`{"type":"prompt","message":""}`,
		`{"type":"prompt","message":"ok","images":[{"type":"image","data":"x","mimeType":"text/plain"}]}`,
		`{"type":"prompt","message":"ok","images":[{"type":"file","data":"x","mimeType":"image/png"}]}`,
		`{"type":"prompt","message":"ok","images":[{"type":"image","data":"x","mimeType":"image/png"}]}`,
		`{"type":"abort","message":"x"}`,
		`{"type":"set_model","provider":"anthropic"}`,
		`{"type":"set_thinking_level","level":"unsafe"}`,
		`{"type":"compact","customInstructions":"x","extra":true}`,
		`{"type":"get_state"}{"type":"abort"}`,
		`[]`,
		`not-json`,
	}
	for _, input := range invalid {
		if _, err := parsePiCommand([]byte(input)); err == nil {
			t.Fatalf("expected rejection for %s", input)
		}
	}
}

func TestLFJSONReaderStrictLFAndUnicodeSeparators(t *testing.T) {
	input := "{\"text\":\"a\u2028b\u2029c\"}\r\n{\"n\":2}\n"
	reader := newLFJSONReader(strings.NewReader(input), piRPCMaxLine)
	first, err := reader.next()
	if err != nil || !bytes.Contains(first, []byte("\u2028")) {
		t.Fatalf("first=%q err=%v", first, err)
	}
	second, err := reader.next()
	if err != nil || string(second) != `{"n":2}` {
		t.Fatalf("second=%q err=%v", second, err)
	}
}

type chunkReader struct {
	chunks [][]byte
}

func (r *chunkReader) Read(p []byte) (int, error) {
	if len(r.chunks) == 0 {
		return 0, io.EOF
	}
	chunk := r.chunks[0]
	r.chunks = r.chunks[1:]
	return copy(p, chunk), nil
}

func TestLFJSONReaderPartialAndMultipleChunks(t *testing.T) {
	reader := newLFJSONReader(&chunkReader{chunks: [][]byte{[]byte(`{"a":`), []byte("1}\n{\"b\":2}\n")}}, piRPCMaxLine)
	for _, want := range []string{`{"a":1}`, `{"b":2}`} {
		got, err := reader.next()
		if err != nil || string(got) != want {
			t.Fatalf("got=%q want=%q err=%v", got, want, err)
		}
	}
}

func TestLFJSONReaderLargeInvalidAndOverLimit(t *testing.T) {
	large := `{"data":"` + strings.Repeat("x", 70*1024) + `"}`
	reader := newLFJSONReader(strings.NewReader(large+"\n"), piRPCMaxLine)
	if got, err := reader.next(); err != nil || len(got) <= 64*1024 {
		t.Fatalf("len=%d err=%v", len(got), err)
	}
	if _, err := newLFJSONReader(strings.NewReader("bad\n"), piRPCMaxLine).next(); err == nil {
		t.Fatal("expected invalid JSON error")
	}
	over := `{"data":"` + strings.Repeat("x", piRPCMaxLine) + `"}`
	if _, err := newLFJSONReader(strings.NewReader(over+"\n"), piRPCMaxLine).next(); err == nil {
		t.Fatal("expected line limit error")
	}
}

func TestPiRPCArgsEnableAllToolsAndApproval(t *testing.T) {
	joined := strings.Join(piRPCArgs("deepseek/deepseek-v4-flash", "session-one", "high", ""), " ")
	for _, required := range []string{"--mode rpc", "--approve", "--model deepseek/deepseek-v4-flash", "--thinking high", "--session-id session-one"} {
		if !strings.Contains(joined, required) {
			t.Fatalf("missing %q in %q", required, joined)
		}
	}
	for _, forbidden := range []string{"--no-tools", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--no-approve"} {
		if strings.Contains(joined, forbidden) {
			t.Fatalf("unexpected restriction %q in %q", forbidden, joined)
		}
	}
}

func TestParsePiModelList(t *testing.T) {
	models := parsePiModelList("anthropic/claude-sonnet reasoning context: 200k\nopenai/gpt-5 (128k tokens)\n")
	if len(models) != 2 || models[0].Provider != "anthropic" || models[0].ID != "claude-sonnet" || !models[0].Reasoning || models[0].ContextWindow != 200000 || models[1].ContextWindow != 128000 {
		t.Fatalf("models=%+v", models)
	}
}

func TestParsePiModelListTable(t *testing.T) {
	models := parsePiModelList("provider  model  context  max-out  thinking  images\ncombo  fast  370K  65.5K  yes  yes\nplain  no-think  1.0M  128K  no  no\n")
	if len(models) != 2 || models[0] != (modelOption{Provider: "combo", ID: "fast", ContextWindow: 370000, Reasoning: true}) || models[1] != (modelOption{Provider: "plain", ID: "no-think", ContextWindow: 1000000, Reasoning: false}) {
		t.Fatalf("models=%+v", models)
	}
}

func TestPiRuntimeEnvKeepsModelCredentialsButBlocksConnectorSecrets(t *testing.T) {
	env := piRuntimeEnv([]string{
		"HOME=/home/test",
		"ANTHROPIC_API_KEY=provider-secret",
		"MACHINE_TOKEN=connector-secret",
		"RELAY_URL=ws://relay",
		"LOG_MESSAGES=1",
	})
	joined := strings.Join(env, "\n")
	if !strings.Contains(joined, "ANTHROPIC_API_KEY=provider-secret") {
		t.Fatalf("provider credential missing: %s", joined)
	}
	for _, secret := range []string{"MACHINE_TOKEN=connector-secret", "RELAY_URL=ws://relay", "LOG_MESSAGES=1"} {
		if strings.Contains(joined, secret) {
			t.Fatalf("connector secret leaked: %s", joined)
		}
	}
}

func TestPiProcessExitAndClose(t *testing.T) {
	if os.Getenv("LAY_PI_HELPER") == "1" {
		mode := os.Getenv("LAY_PI_HELPER_MODE")
		if mode == "exit" {
			os.Exit(7)
		}
		_, _ = io.Copy(io.Discard, os.Stdin)
		os.Exit(0)
	}

	t.Run("exit", func(t *testing.T) {
		t.Setenv("LAY_PI_HELPER_MODE", "exit")
		process, err := startTestProcess(context.Background(), t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		select {
		case <-process.waitDone:
			if exitCode(process.waitErr) != 7 {
				t.Fatalf("exit=%d err=%v", exitCode(process.waitErr), process.waitErr)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("helper did not exit")
		}
	})

	t.Run("close", func(t *testing.T) {
		t.Setenv("LAY_PI_HELPER_MODE", "wait")
		process, err := startTestProcess(context.Background(), t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		done := make(chan struct{})
		go func() { process.close(); close(done) }()
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Fatal("process close timed out")
		}
		select {
		case <-process.waitDone:
		default:
			t.Fatal("process was not reaped")
		}
	})
}

func startTestProcess(ctx context.Context, cwd string) (*piProcess, error) {
	cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=TestPiProcessExitAndClose")
	cmd.Dir = cwd
	cmd.Env = append(piRuntimeEnv(os.Environ()), "LAY_PI_HELPER=1", "LAY_PI_HELPER_MODE="+os.Getenv("LAY_PI_HELPER_MODE"))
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
