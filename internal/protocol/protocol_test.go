package protocol

import "testing"

func TestStrictParsers(t *testing.T) {
	if _, err := ParseTunnelOpen([]byte(`{"type":"tunnel.open","version":1,"machineId":"mac","token":"web"}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := ParseTunnelOpen([]byte(`{"type":"tunnel.open","version":1,"machineId":"mac","token":"web","extra":true}`)); err == nil {
		t.Fatal("accepted unknown field")
	}
	if err := ParseReady([]byte(`{"type":"data.ready","version":1,"tunnelId":"id"}`), "data.ready", "id"); err != nil {
		t.Fatal(err)
	}
	if epoch, err := ParseControlReady([]byte(`{"type":"control.ready","version":1,"epoch":"epoch"}`)); err != nil || epoch != "epoch" {
		t.Fatalf("epoch=%q err=%v", epoch, err)
	}
	if _, err := ParseDataOpen([]byte(`{"type":"data.open","version":1,"machineId":"mac","tunnelId":"id"}`)); err == nil {
		t.Fatal("accepted data.open without epoch/capability")
	}
	if _, err := ParseDataOpen([]byte(`{"type":"data.open","version":1,"machineId":"mac","tunnelId":"id","epoch":"epoch","capability":"cap"}`)); err != nil {
		t.Fatal(err)
	}
}
