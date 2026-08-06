package connector

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestProjectStatePersists(t *testing.T) {
	statePath := filepath.Join(t.TempDir(), "state.json")
	projectDir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	manager, err := newPiSessionManager("pi", "model", statePath, "")
	if err != nil {
		t.Fatal(err)
	}
	project, err := manager.addProject("Lay", projectDir)
	if err != nil {
		t.Fatal(err)
	}
	if project.Name != "Lay" || project.Directory != projectDir {
		t.Fatalf("project=%+v", project)
	}
	info, err := os.Stat(statePath)
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatalf("state mode=%v err=%v", info.Mode().Perm(), err)
	}

	reloaded, err := newPiSessionManager("pi", "model", statePath, "")
	if err != nil {
		t.Fatal(err)
	}
	projects := reloaded.listProjects()
	if len(projects) != 1 || projects[0].ID != project.ID || projects[0].Directory != projectDir {
		t.Fatalf("projects=%+v", projects)
	}
}

func TestProjectDirectoryValidationAndRemoval(t *testing.T) {
	manager, err := newPiSessionManager("pi", "model", filepath.Join(t.TempDir(), "state.json"), "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = manager.addProject("bad", "relative"); err == nil {
		t.Fatal("expected relative directory rejection")
	}
	directory := t.TempDir()
	project, err := manager.addProject("", directory)
	if err != nil || project.Name != filepath.Base(directory) {
		t.Fatalf("project=%+v err=%v", project, err)
	}
	if _, err = manager.addProject("again", directory); err == nil {
		t.Fatal("expected duplicate rejection")
	}
	if err = manager.removeProject(project.ID); err != nil {
		t.Fatal(err)
	}
	if len(manager.listProjects()) != 0 {
		t.Fatal("project was not removed")
	}
}

func TestSessionMetadataPersistsAndCanResume(t *testing.T) {
	statePath := filepath.Join(t.TempDir(), "state.json")
	manager, err := newPiSessionManager("pi", "model", statePath, "")
	if err != nil {
		t.Fatal(err)
	}
	project, err := manager.addProject("project", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	manager.start = func(_ context.Context, _, _, model, _, thinkingLevel, _ string) (*piProcess, error) {
		if model != "anthropic/claude" || thinkingLevel != "high" {
			t.Fatalf("model=%q thinkingLevel=%q", model, thinkingLevel)
		}
		return startTestProcess(context.Background(), t.TempDir())
	}
	t.Setenv("LAY_PI_HELPER_MODE", "wait")
	session, err := manager.createSession(project.ID, "anthropic/claude", "high")
	if err != nil {
		t.Fatal(err)
	}
	if !session.info().Running {
		t.Fatal("session should be running")
	}
	session.stop()
	select {
	case <-session.process.waitDone:
	case <-time.After(3 * time.Second):
		t.Fatal("session did not stop")
	}
	deadline := time.Now().Add(time.Second)
	for session.info().Running && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}

	reloaded, err := newPiSessionManager("pi", "model", statePath, "")
	if err != nil {
		t.Fatal(err)
	}
	sessions, err := reloaded.listSessions(project.ID)
	if err != nil || len(sessions) != 1 || sessions[0].ID != session.id || sessions[0].Running || sessions[0].Model != "anthropic/claude" || sessions[0].ThinkingLevel != "high" {
		t.Fatalf("sessions=%+v err=%v", sessions, err)
	}
}

func TestSessionStopsAfterIdleTimeout(t *testing.T) {
	manager, err := newPiSessionManager("pi", "model", filepath.Join(t.TempDir(), "state.json"), "")
	if err != nil {
		t.Fatal(err)
	}
	project, err := manager.addProject("project", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	manager.idleTimeout = 20 * time.Millisecond
	manager.start = func(_ context.Context, _, _, _, _, _, _ string) (*piProcess, error) {
		return startTestProcess(context.Background(), t.TempDir())
	}
	t.Setenv("LAY_PI_HELPER_MODE", "wait")
	session, err := manager.createSession(project.ID, "", "")
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.After(time.Second)
	for session.info().Running {
		select {
		case <-deadline:
			t.Fatal("session did not stop after idle timeout")
		case <-time.After(time.Millisecond):
		}
	}
}

func TestSessionArchiveStopsAndPersists(t *testing.T) {
	statePath := filepath.Join(t.TempDir(), "state.json")
	manager, err := newPiSessionManager("pi", "model", statePath, "")
	if err != nil {
		t.Fatal(err)
	}
	project, err := manager.addProject("project", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	manager.start = func(_ context.Context, _, _, _, _, _, _ string) (*piProcess, error) {
		return startTestProcess(context.Background(), t.TempDir())
	}
	t.Setenv("LAY_PI_HELPER_MODE", "wait")
	session, err := manager.createSession(project.ID, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if err := manager.archiveSession(session.id); err != nil {
		t.Fatal(err)
	}
	info := session.info()
	if info.Running || info.ArchivedAt == "" {
		t.Fatalf("session=%+v", info)
	}
	if _, err := manager.resumeSession(session.id); err == nil {
		t.Fatal("archived session resumed")
	}
	reloaded, err := newPiSessionManager("pi", "model", statePath, "")
	if err != nil {
		t.Fatal(err)
	}
	persisted, ok := reloaded.get(session.id)
	if !ok || persisted.info().ArchivedAt == "" {
		t.Fatalf("persisted=%+v ok=%v", persisted, ok)
	}
	if err := reloaded.unarchiveSession(session.id); err != nil || persisted.info().ArchivedAt != "" {
		t.Fatalf("unarchive err=%v", err)
	}
}

func TestLoadVersionOneState(t *testing.T) {
	statePath := filepath.Join(t.TempDir(), "state.json")
	directory := resolvedTempDir(t)
	state := `{"version":1,"projects":[{"id":"p","name":"project","directory":"` + directory + `","createdAt":"2026-01-01T00:00:00Z"}],"sessions":[{"id":"s","projectId":"p","createdAt":"2026-01-01T00:00:00Z"}]}`
	if err := os.WriteFile(statePath, []byte(state), 0600); err != nil {
		t.Fatal(err)
	}
	manager, err := newPiSessionManager("pi", "model", statePath, "")
	if err != nil {
		t.Fatal(err)
	}
	if sessions, err := manager.listSessions("p"); err != nil || len(sessions) != 1 || sessions[0].Model != "" || sessions[0].ArchivedAt != "" {
		t.Fatalf("sessions=%+v err=%v", sessions, err)
	}
}
func TestSessionPromptClaim(t *testing.T) {
	session := &managedPiSession{}
	if !session.claimPrompt("message-1") {
		t.Fatal("first claim rejected")
	}
	if session.claimPrompt("message-1") {
		t.Fatal("duplicate claim accepted")
	}
	session.releasePrompt("message-1")
	if !session.claimPrompt("message-1") {
		t.Fatal("released claim rejected")
	}
}

func TestParseSessionCommandStrict(t *testing.T) {
	valid := []string{
		`{"id":"1","type":"projects.list"}`,
		`{"type":"project.add","name":"Lay","directory":"/tmp"}`,
		`{"type":"session.create","projectId":"p"}`,
	}
	for _, input := range valid {
		if _, err := parseSessionCommand([]byte(input)); err != nil {
			t.Fatalf("input=%s err=%v", input, err)
		}
	}
	invalid := []string{
		`{"type":"projects.list","extra":1}`,
		`{"type":"projects.list"}{}`,
		`{"id":{},"type":"projects.list"}`,
		`[]`,
	}
	for _, input := range invalid {
		if _, err := parseSessionCommand([]byte(input)); err == nil {
			t.Fatalf("expected rejection: %s", input)
		}
	}
}

func TestBoundedHistoryResponseRemovesImageData(t *testing.T) {
	image := strings.Repeat("a", maxRelayHistoryResponse)
	response := []byte(`{"id":"history","type":"response","command":"get_messages","success":true,"data":{"messages":[{"role":"user","content":[{"type":"text","text":"keep this"},{"type":"image","data":"` + image + `","mimeType":"image/jpeg"}]},{"role":"assistant","content":[{"type":"text","text":"reply"}]}]}}`)
	bounded := boundedHistoryResponse(response)
	if len(bounded) > maxRelayHistoryResponse {
		t.Fatalf("response size=%d", len(bounded))
	}
	if bytes.Contains(bounded, []byte(image)) {
		t.Fatal("image data remained in bounded history")
	}
	if !bytes.Contains(bounded, []byte("keep this")) || !bytes.Contains(bounded, []byte("reply")) {
		t.Fatalf("bounded=%s", bounded)
	}
}
