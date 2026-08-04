//go:build !darwin

package connector

func startKeepAwake() (func(), error) {
	return func() {}, nil
}
