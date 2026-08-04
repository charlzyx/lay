//go:build darwin

package connector

import (
	"os"
	"os/exec"
	"sync"
	"time"
)

func startKeepAwake() (func(), error) {
	command := exec.Command("/usr/bin/caffeinate", "-i", "-s")
	if err := command.Start(); err != nil {
		return nil, err
	}
	done := make(chan struct{})
	go func() {
		_ = command.Wait()
		close(done)
	}()
	var once sync.Once
	return func() {
		once.Do(func() {
			if command.Process != nil {
				_ = command.Process.Signal(os.Interrupt)
			}
			select {
			case <-done:
			case <-time.After(time.Second):
				if command.Process != nil {
					_ = command.Process.Kill()
				}
				<-done
			}
		})
	}, nil
}
