package main

import (
	"github.com/didi/lay/internal/relay"
	"log"
	"os"
	"os/signal"
	"syscall"
)

func main() {
	options, err := relay.OptionsFromEnv(os.Getenv)
	if err != nil {
		log.Fatal(err)
	}
	server, err := relay.Start(options)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("relay listening on port %d", server.Port())
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGINT, syscall.SIGTERM)
	<-signals
	if err := server.Close(); err != nil {
		log.Printf("shutdown: %v", err)
	}
}
