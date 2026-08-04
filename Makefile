.PHONY: test vet build hash-password release clean

test:
	go test ./...

vet:
	go vet ./...

build:
	go build -o dist/lay-relay ./cmd/lay-relay
	go build -o dist/lay-connector ./cmd/lay-connector

hash-password:
	go run ./cmd/lay-hash-password

release:
	rm -rf dist-deploy
	mkdir -p dist-deploy
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags='-s -w' -o dist-deploy/lay-relay ./cmd/lay-relay
	CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 go build -trimpath -ldflags='-s -w' -o dist-deploy/lay-connector ./cmd/lay-connector
	pnpm build
	cp -R apps/web/dist dist-deploy/web

clean:
	rm -rf dist dist-deploy apps/web/dist
