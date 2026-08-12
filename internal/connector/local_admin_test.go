package connector

import (
	"encoding/json"
	"io"
	"net"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func startLocalAdminTest(t *testing.T) (*Connector, string) {
	t.Helper()
	connector, err := New(Options{
		RelayURL: "ws://127.0.0.1:1", MachineID: "host_test", MachineToken: "token",
		Adapter: "pi", PiExecutable: testExecutable(t), StatePath: filepath.Join(t.TempDir(), "state.json"),
		LocalHost: "127.0.0.1", LocalPort: 0, MinBackoff: time.Second,
	})
	if err != nil {
		t.Fatal(err)
	}
	connector.mu.Lock()
	connector.cancel = func() {}
	connector.mu.Unlock()
	if err = connector.startLocalServer(); err != nil {
		t.Fatal(err)
	}
	address := connector.LocalAddress()
	t.Cleanup(func() {
		connector.mu.Lock()
		server := connector.localServer
		connector.mu.Unlock()
		if server != nil {
			_ = server.Close()
		}
		connector.wg.Wait()
		connector.piSessions.close()
	})
	return connector, address
}

func testExecutable(t *testing.T) string {
	t.Helper()
	path, err := filepath.Abs("../../" + filepath.Base("go.mod"))
	if err != nil {
		t.Fatal(err)
	}
	_ = path
	return "/bin/cat"
}

func TestLocalAdminPageAndAPI(t *testing.T) {
	_, base := startLocalAdminTest(t)
	response, err := http.Get(base + "/")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(response.Body)
	response.Body.Close()
	if response.StatusCode != http.StatusOK || !strings.Contains(string(body), "Lay Host") || !strings.Contains(string(body), "charlzyx/lay") {
		t.Fatalf("status=%d body=%s", response.StatusCode, body)
	}
	csp := response.Header.Get("Content-Security-Policy")
	if !strings.Contains(csp, "script-src 'nonce-") || strings.Contains(csp, "script-src 'unsafe-inline'") {
		t.Fatalf("unexpected CSP: %s", csp)
	}
	if strings.Contains(string(body), "onclick=") || !strings.Contains(string(body), "nonce=") || !strings.Contains(string(body), "data-action=") {
		t.Fatalf("page still contains unsafe inline handlers or missing nonce/delegation: %s", body)
	}
	response, err = http.Get(base + "/api/status")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var status map[string]any
	if json.NewDecoder(response.Body).Decode(&status) != nil || status["hostId"] != "host_test" || status["online"] != false {
		t.Fatalf("status=%v", status)
	}
}

func TestLocalAdminProjectLifecycle(t *testing.T) {
	_, base := startLocalAdminTest(t)
	directory := t.TempDir()
	response := localRequest(t, http.MethodPost, base+"/api/projects", `{"name":"Lay","directory":"`+directory+`"}`)
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("add status=%d", response.StatusCode)
	}
	var added map[string]any
	_ = json.NewDecoder(response.Body).Decode(&added)
	response.Body.Close()
	projectID := added["project"].(map[string]any)["id"].(string)
	response = localRequest(t, http.MethodGet, base+"/api/projects", "")
	var listed map[string]any
	_ = json.NewDecoder(response.Body).Decode(&listed)
	response.Body.Close()
	if len(listed["projects"].([]any)) != 1 {
		t.Fatalf("projects=%v", listed)
	}
	response = localRequest(t, http.MethodDelete, base+"/api/projects/"+projectID, "")
	response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("delete status=%d", response.StatusCode)
	}
}

func TestLocalAdminRejectsUnsafeMutations(t *testing.T) {
	_, base := startLocalAdminTest(t)
	for _, test := range []struct {
		name   string
		header string
		value  string
		status int
	}{
		{"missing content type", "", "", http.StatusUnsupportedMediaType},
		{"wrong content type", "Content-Type", "text/plain", http.StatusUnsupportedMediaType},
		{"cross origin", "Origin", "http://evil.example", http.StatusForbidden},
	} {
		t.Run(test.name, func(t *testing.T) {
			req, err := http.NewRequest(http.MethodPost, base+"/api/projects", strings.NewReader(`{"name":"x","directory":"/tmp"}`))
			if err != nil {
				t.Fatal(err)
			}
			if test.header != "" {
				req.Header.Set(test.header, test.value)
			}
			response, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			response.Body.Close()
			if response.StatusCode != test.status {
				t.Fatalf("status=%d, want %d", response.StatusCode, test.status)
			}
		})
	}
}

func TestLocalAdminRequiresLoopback(t *testing.T) {
	handler := localOnly(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	request, _ := http.NewRequest(http.MethodGet, "http://host/", nil)
	request.RemoteAddr = net.JoinHostPort("192.0.2.10", "1234")
	recorder := &responseRecorder{header: make(http.Header)}
	handler.ServeHTTP(recorder, request)
	if recorder.status != http.StatusForbidden {
		t.Fatalf("status=%d", recorder.status)
	}
}

type responseRecorder struct {
	header http.Header
	status int
}

func (r *responseRecorder) Header() http.Header       { return r.header }
func (r *responseRecorder) Write([]byte) (int, error) { return 0, nil }
func (r *responseRecorder) WriteHeader(status int)    { r.status = status }

func localRequest(t *testing.T, method, endpoint, body string) *http.Response {
	t.Helper()
	request, err := http.NewRequest(method, endpoint, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	return response
}
