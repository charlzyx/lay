package connector

import (
	"errors"
	"fmt"
	"os/exec"
)

// agentSpec describes how an ACP implementation is launched. Package is used
// with npx -y; Binary is resolved with PATH lookup and is never accepted just
// because a configured name looks plausible.
type agentSpec struct {
	Name    string
	Binary  string
	Package string
}

type agentRegistry struct {
	agents map[string]agentSpec
}

func builtinAgentRegistry() *agentRegistry {
	return &agentRegistry{agents: map[string]agentSpec{
		"pi":     {Name: "Pi", Package: "pi-acp"},
		"claude": {Name: "Claude", Package: "@agentclientprotocol/claude-agent-acp"},
		"codex":  {Name: "Codex", Package: "@agentclientprotocol/codex-acp"},
	}}
}

// canonicalAgentID keeps persisted sessions and older clients compatible while
// ensuring that agent IDs crossing the user-facing protocol are stable.
func canonicalAgentID(name string) string {
	switch name {
	case "pi-acp":
		return "pi"
	case "codex-acp":
		return "codex"
	case "claude-acp":
		return "claude"
	default:
		return name
	}
}

func (r *agentRegistry) lookup(name string) (agentSpec, bool) {
	if r == nil {
		return agentSpec{}, false
	}
	spec, ok := r.agents[canonicalAgentID(name)]
	return spec, ok
}

// agentCommand returns an argv suitable for exec.Command. It performs no shell
// interpolation. The executable check is intentionally separate from command
// generation, making generation deterministic and easy to test.
func agentCommand(spec agentSpec, lookup func(string) (string, error)) ([]string, error) {
	if spec.Binary != "" {
		path, err := lookup(spec.Binary)
		if err != nil {
			return nil, fmt.Errorf("agent %s is unavailable: %w", spec.Name, err)
		}
		return []string{path}, nil
	}
	if spec.Package != "" {
		npx, err := lookup("npx")
		if err != nil {
			return nil, fmt.Errorf("agent %s is unavailable: npx is not in PATH", spec.Name)
		}
		return []string{npx, "-y", spec.Package}, nil
	}
	return nil, errors.New("agent has no launch command")
}

func (r *agentRegistry) resolve(name string) ([]string, error) {
	spec, ok := r.lookup(name)
	if !ok {
		return nil, fmt.Errorf("unknown ACP agent: %s", name)
	}
	return agentCommand(spec, exec.LookPath)
}

func resolveAgentCommand(name string) ([]string, error) {
	return builtinAgentRegistry().resolve(name)
}
