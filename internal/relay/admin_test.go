package relay

import (
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestAdminPage(t *testing.T) {
	_, base := startAPI(t, true)
	response, err := http.Get(base + "/")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusOK || !strings.Contains(response.Header.Get("Content-Type"), "text/html") {
		t.Fatalf("status=%d content-type=%s", response.StatusCode, response.Header.Get("Content-Type"))
	}
	for _, required := range []string{"Lay 管理控制台", "账号", "设备", "项目", "/v1/auth/login", "/v1/hosts", "projects.list"} {
		if !strings.Contains(string(body), required) {
			t.Fatalf("missing %q", required)
		}
	}
	if response.Header.Get("Cache-Control") != "no-store" || response.Header.Get("Content-Security-Policy") == "" {
		t.Fatal("missing admin page security headers")
	}
	if strings.Contains(string(body), "onclick=") || strings.Contains(string(body), "innerHTML=") {
		t.Fatal("admin page contains unsafe inline handlers or HTML assignment")
	}
	if !strings.Contains(response.Header.Get("Content-Security-Policy"), "script-src 'nonce-") {
		t.Fatal("admin page CSP does not use a nonce")
	}
}

func TestAdminPageRejectsOtherMethods(t *testing.T) {
	_, base := startAPI(t, true)
	request, _ := http.NewRequest(http.MethodPost, base+"/", strings.NewReader(""))
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusMethodNotAllowed {
		t.Fatalf("status=%d", response.StatusCode)
	}
}
