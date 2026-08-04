package main

import (
	"bytes"
	"fmt"
	"log"
	"os"

	"github.com/didi/lay/internal/auth"
	"golang.org/x/term"
)

func main() {
	if len(os.Args) != 1 {
		log.Fatal("usage: lay-hash-password")
	}
	if !term.IsTerminal(int(os.Stdin.Fd())) {
		log.Fatal("standard input must be a terminal")
	}
	fmt.Fprint(os.Stderr, "Password: ")
	password, err := term.ReadPassword(int(os.Stdin.Fd()))
	fmt.Fprintln(os.Stderr)
	if err != nil {
		log.Fatal(err)
	}
	defer clear(password)
	fmt.Fprint(os.Stderr, "Confirm password: ")
	confirmation, err := term.ReadPassword(int(os.Stdin.Fd()))
	fmt.Fprintln(os.Stderr)
	if err != nil {
		log.Fatal(err)
	}
	defer clear(confirmation)
	if !bytes.Equal(password, confirmation) {
		log.Fatal("passwords do not match")
	}
	hash, err := auth.HashPassword(password)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(hash)
}
