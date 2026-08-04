package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"syscall"

	"github.com/didi/lay/internal/connector"
)

func main() {
	options, err := connector.OptionsFromEnv(os.Getenv)
	if err != nil {
		log.Fatal(err)
	}
	if options.RelayURL == "" {
		log.Fatal("RELAY_URL is required")
	}
	path := connector.DefaultCredentialsPath()
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()
	credentials, err := connector.EnsureCredentials(ctx, options.RelayURL, path, os.Stdout)
	if err != nil {
		log.Fatal(err)
	}
	options.MachineID = credentials.HostID
	options.MachineToken = credentials.MachineToken
	if options.StatePath == "" {
		options.StatePath = connector.DefaultStatePath()
	}
	client, err := connector.New(options)
	if err != nil {
		log.Fatal(err)
	}
	client.Start()
	log.Printf("Host connected as %s", options.MachineID)
	if address := client.LocalAddress(); address != "" {
		log.Printf("Host management: %s", address)
	}
	<-ctx.Done()
	client.Stop()
}
