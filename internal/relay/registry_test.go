package relay

import "testing"

func TestRegistryInitialState(t *testing.T) {
	r := &Relay{controls: make(map[string]*controlSession), tunnels: make(map[string]*tunnel)}
	if r.TunnelCount() != 0 || r.ControlOnline("host") {
		t.Fatal("unexpected initial state")
	}
}
