package connector

import (
	"bufio"
	"encoding/json"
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
	manager, err := newPiSessionManager("pi", "model", statePath, "", fakeACPRegistry(t))
	if err != nil {
		t.Fatal(err)
	}
	project, err := manager.addProject("project", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	session, err := manager.createSession(project.ID, "anthropic/claude", "high")
	if err != nil {
		t.Fatal(err)
	}
	if !session.info().Running {
		t.Fatal("session should be running")
	}
	if info := session.info(); info.Model != "anthropic/claude" || info.ThinkingLevel != "high" {
		t.Fatalf("session metadata=%+v", info)
	}
	session.stop()
	deadline := time.Now().Add(3 * time.Second)
	for session.info().Running && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if session.info().Running {
		t.Fatal("session did not stop")
	}

	reloaded, err := newPiSessionManager("pi", "model", statePath, "", fakeACPRegistry(t))
	if err != nil {
		t.Fatal(err)
	}
	sessions, err := reloaded.listSessions(project.ID)
	if err != nil || len(sessions) != 1 || sessions[0].ID != session.id || sessions[0].Running || sessions[0].Model != "anthropic/claude" || sessions[0].ThinkingLevel != "high" {
		t.Fatalf("sessions=%+v err=%v", sessions, err)
	}
}

func TestSessionArchiveStopsAndPersists(t *testing.T) {
	statePath := filepath.Join(t.TempDir(), "state.json")
	manager, err := newPiSessionManager("pi", "model", statePath, "", fakeACPRegistry(t))
	if err != nil {
		t.Fatal(err)
	}
	project, err := manager.addProject("project", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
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
	reloaded, err := newPiSessionManager("pi", "model", statePath, "", fakeACPRegistry(t))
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
		`{"type":"prompt","message":"hello"}`,
		`{"type":"get_messages"}`,
		`{"type":"compact"}`,
	}
	for _, input := range invalid {
		if _, err := parseSessionCommand([]byte(input)); err == nil {
			t.Fatalf("expected rejection: %s", input)
		}
	}
}

func TestListAgentsOnlyCanonical(t *testing.T) {
	manager, err := newPiSessionManager("pi", "model", filepath.Join(t.TempDir(), "state.json"), "")
	if err != nil {
		t.Fatal(err)
	}
	agents := manager.listAgents()
	if len(agents) != 3 {
		t.Fatalf("agents=%+v", agents)
	}
	for _, agent := range agents {
		switch agent["id"] {
		case "pi", "codex", "claude":
		default:
			t.Fatalf("unexpected agent id: %v", agent["id"])
		}
	}
}

func fakeACPRegistry(t *testing.T) *agentRegistry {
	t.Helper()
	bin, err := filepath.Abs(os.Args[0])
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	npx := filepath.Join(dir, "npx")
	script := "#!/bin/sh\nLAY_FAKE_ACP=1 exec " + shQuote(bin) + " -test.run=TestFakeACPHelper\n"
	if err := os.WriteFile(npx, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	return &agentRegistry{agents: map[string]agentSpec{
		"pi": {Name: "Pi", Package: "pi-acp"},
	}}
}

func shQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", `'\''`) + "'"
}

// TestFakeACPHelper 是 fakeACPRegistry 启动的 ACP 假 agent：
// 响应 initialize/session/new/session/load，并在 session/prompt 时
// 发送一条 session/update 通知后回包。
func TestFakeACPHelper(t *testing.T) {
	if os.Getenv("LAY_FAKE_ACP") != "1" {
		return
	}
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 1024*1024), 1024*1024)
	for scanner.Scan() {
		var msg acpMessage
		if json.Unmarshal(scanner.Bytes(), &msg) != nil || msg.Method == "" {
			continue
		}
		switch msg.Method {
		case "initialize":
			_, _ = os.Stdout.Write(append(acpResponse(msg.ID, map[string]any{
				"protocolVersion": 1,
				"agentCapabilities": map[string]any{
					"loadSession":        true,
					"promptCapabilities": map[string]any{"image": true},
				},
				"agentInfo": map[string]any{"name": "fake-pi", "version": "0.1"},
			}), '\n'))
		case "session/new":
			_, _ = os.Stdout.Write(append(acpResponse(msg.ID, map[string]any{"sessionId": "backend-" + randomID()}), '\n'))
		case "session/load":
			_, _ = os.Stdout.Write(append(acpResponse(msg.ID, map[string]any{"sessionId": acpParamsSessionID(msg.Params)}), '\n'))
		case "session/prompt":
			_, _ = os.Stdout.Write(append(acpNotification("session/update", map[string]any{
				"sessionId": "backend-ignored",
				"update": map[string]any{
					"sessionUpdate": "agent_message_chunk",
					"messageId":     string(msg.ID),
					"content":       map[string]any{"type": "text", "text": "persistent-ok"},
				},
			}), '\n'))
			_, _ = os.Stdout.Write(append(acpResponse(msg.ID, map[string]any{"stopReason": "end_turn"}), '\n'))
		case "session/cancel":
			_, _ = os.Stdout.Write(append(acpResponse(msg.ID, map[string]any{"stopReason": "cancelled"}), '\n'))
		default:
			_, _ = os.Stdout.Write(append(acpResponse(msg.ID, map[string]any{"ok": true}), '\n'))
		}
	}
	os.Exit(0)
}

func acpParamsSessionID(raw json.RawMessage) string {
	var params struct {
		SessionID string `json:"sessionId"`
	}
	if json.Unmarshal(raw, &params) != nil {
		return ""
	}
	return params.SessionID
}

func TestCountExternalMessage(t *testing.T) {
	s := &managedPiSession{}
	msg := func(kind string) json.RawMessage {
		return json.RawMessage(`{"update":{"sessionUpdate":"` + kind + `"}}`)
	}
	// user -> assistant 计 1 条
	s.countExternalMessage(msg("user_message_chunk"))
	s.countExternalMessage(msg("agent_message_chunk"))
	if s.messageCount != 1 {
		t.Fatalf("expected 1, got %d", s.messageCount)
	}
	// 同一 assistant 后续 chunk 不重复计
	s.countExternalMessage(msg("agent_message_chunk"))
	if s.messageCount != 1 {
		t.Fatalf("expected still 1, got %d", s.messageCount)
	}
	// 第二轮 user -> assistant 计 2
	s.countExternalMessage(msg("user_message_chunk"))
	s.countExternalMessage(msg("agent_thought_chunk"))
	if s.messageCount != 2 {
		t.Fatalf("expected 2, got %d", s.messageCount)
	}
}
