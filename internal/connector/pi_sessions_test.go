package connector

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestProjectStatePersists(t *testing.T) {
	statePath := filepath.Join(t.TempDir(), "state.json")
	projectDir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	manager, err := newPiSessionManager("pi", "model", statePath)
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

	reloaded, err := newPiSessionManager("pi", "model", statePath)
	if err != nil {
		t.Fatal(err)
	}
	projects := reloaded.listProjects()
	if len(projects) != 1 || projects[0].ID != project.ID || projects[0].Directory != projectDir {
		t.Fatalf("projects=%+v", projects)
	}
}

func TestProjectDirectoryValidationAndRemoval(t *testing.T) {
	manager, err := newPiSessionManager("pi", "model", filepath.Join(t.TempDir(), "state.json"))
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
	manager, err := newPiSessionManager("pi", "model", statePath)
	if err != nil {
		t.Fatal(err)
	}
	project, err := manager.addProject("project", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	manager.start = func(_ context.Context, _, _, _, _ string) (*piProcess, error) {
		return startTestProcess(context.Background(), t.TempDir())
	}
	t.Setenv("LAY_PI_HELPER_MODE", "wait")
	session, err := manager.createSession(project.ID)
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

	reloaded, err := newPiSessionManager("pi", "model", statePath)
	if err != nil {
		t.Fatal(err)
	}
	sessions, err := reloaded.listSessions(project.ID)
	if err != nil || len(sessions) != 1 || sessions[0].ID != session.id || sessions[0].Running {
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
	}
	for _, input := range invalid {
		if _, err := parseSessionCommand([]byte(input)); err == nil {
			t.Fatalf("expected rejection: %s", input)
		}
	}
}
