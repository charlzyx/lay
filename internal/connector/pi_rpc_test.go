package connector

import (
	"bytes"
	"io"
	"strings"
	"testing"
)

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
