package connector

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestDiscoverAndImportPiSessionForSpecifiedProject(t *testing.T) {
	agentDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	projectDir := resolvedTempDir(t)
	otherDir := resolvedTempDir(t)
	manager, err := newPiSessionManager("pi", "model", filepath.Join(t.TempDir(), "state.json"), "")
	if err != nil {
		t.Fatal(err)
	}
	project, err := manager.addProject("Lay", projectDir)
	if err != nil {
		t.Fatal(err)
	}
	other, err := manager.addProject("Other", otherDir)
	if err != nil {
		t.Fatal(err)
	}
	writePiSession(t, agentDir, projectDir, "lay-history", "2026-08-01T10:00:00Z")
	writePiSession(t, agentDir, otherDir, "other-history", "2026-08-02T10:00:00Z")

	discovered, err := manager.discoverSessions(project.ID)
	if err != nil || len(discovered) != 1 || discovered[0].ID != "lay-history" {
		t.Fatalf("discovered=%+v err=%v", discovered, err)
	}
	otherDiscovered, err := manager.discoverSessions(other.ID)
	if err != nil || len(otherDiscovered) != 1 || otherDiscovered[0].ID != "other-history" {
		t.Fatalf("other=%+v err=%v", otherDiscovered, err)
	}

	imported, err := manager.importSession(project.ID, "lay-history")
	if err != nil || imported.projectID != project.ID || imported.info().Running {
		t.Fatalf("imported=%+v err=%v", imported, err)
	}
	discovered, err = manager.discoverSessions(project.ID)
	if err != nil || len(discovered) != 0 {
		t.Fatalf("imported session still discovered: %+v err=%v", discovered, err)
	}
	listed, err := manager.listSessions(project.ID)
	if err != nil || len(listed) != 1 || listed[0].ID != "lay-history" {
		t.Fatalf("listed=%+v err=%v", listed, err)
	}
}

func TestImportRejectsSessionFromAnotherProject(t *testing.T) {
	agentDir := t.TempDir()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	projectDir := resolvedTempDir(t)
	otherDir := resolvedTempDir(t)
	manager, err := newPiSessionManager("pi", "model", filepath.Join(t.TempDir(), "state.json"), "")
	if err != nil {
		t.Fatal(err)
	}
	project, _ := manager.addProject("Lay", projectDir)
	writePiSession(t, agentDir, otherDir, "private-history", "2026-08-01T10:00:00Z")
	if _, err = manager.importSession(project.ID, "private-history"); err == nil {
		t.Fatal("expected cross-project import rejection")
	}
}

func TestPiSessionDirectoryEncoding(t *testing.T) {
	t.Setenv("PI_CODING_AGENT_DIR", "/tmp/pi-agent")
	got, err := defaultPiSessionDir("/Users/test/project")
	if err != nil || got != filepath.Join("/tmp/pi-agent", "sessions", "--Users-test-project--") {
		t.Fatalf("got=%s err=%v", got, err)
	}
}

func resolvedTempDir(t *testing.T) string {
	t.Helper()
	directory, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return directory
}

func writePiSession(t *testing.T, agentDir, cwd, id, timestamp string) {
	t.Helper()
	t.Setenv("PI_CODING_AGENT_DIR", agentDir)
	directory, err := defaultPiSessionDir(cwd)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(directory, 0700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(directory, timestamp[:10]+"_"+id+".jsonl")
	body := `{"type":"session","version":3,"id":"` + id + `","timestamp":"` + timestamp + `","cwd":"` + cwd + `"}` + "\n"
	if err = os.WriteFile(path, []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
	modified, _ := time.Parse(time.RFC3339, timestamp)
	_ = os.Chtimes(path, modified, modified)
}
