package relay

import "testing"

func TestIdentityConfigIsRequired(t *testing.T) {
	complete := map[string]string{
		"LAY_DB_PATH":                   "identity.db",
		"BOOTSTRAP_ADMIN_USERNAME":      "admin",
		"BOOTSTRAP_ADMIN_PASSWORD_HASH": "hash",
		"PUBLIC_RELAY_ENDPOINT":         "http://relay.example",
	}
	options, err := OptionsFromEnv(func(name string) string { return complete[name] })
	if err != nil || options.DBPath != "identity.db" {
		t.Fatalf("options=%#v err=%v", options, err)
	}
	delete(complete, "LAY_DB_PATH")
	if _, err = OptionsFromEnv(func(name string) string { return complete[name] }); err == nil {
		t.Fatal("missing required identity config accepted")
	}
}
