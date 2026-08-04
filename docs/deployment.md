# 部署指南

本文简要说明 Relay、Host、Android APK 和 GitHub Actions 产物的部署方式。示例均为占位符。

## 构建产物

### GitHub Actions

- `Build Go binaries`：推送 `main` 或创建 PR 时测试 Go，并构建多平台二进制。
- `Build Android APK`：移动端代码变化时执行 typecheck 并生成 debug APK。
- `Release artifacts`：推送 `v*` tag 时创建 GitHub Release。

Actions 页面可下载独立 artifact。Release 包含：

- `lay-relay-linux-amd64.tar.gz`
- `lay-relay-linux-arm64.tar.gz`
- `lay-connector-linux-amd64.tar.gz`
- `lay-connector-linux-arm64.tar.gz`
- `lay-connector-darwin-amd64.tar.gz`
- `lay-connector-darwin-arm64.tar.gz`
- 对应 `.sha256`
- Android debug APK

### 本地构建

```sh
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 \
  go build -trimpath -ldflags='-s -w' -o lay-relay ./cmd/lay-relay

CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 \
  go build -trimpath -ldflags='-s -w' -o lay-connector ./cmd/lay-connector

cd apps/mobile/android
./gradlew assembleDebug
```

## Relay

Relay 需要一个可写 SQLite 路径和管理员 bootstrap hash。

```sh
HOST=0.0.0.0
PORT=8080
LAY_DB_PATH=/var/lib/lay/identity.db
BOOTSTRAP_ADMIN_USERNAME=admin
BOOTSTRAP_ADMIN_PASSWORD_HASH=$argon2id$...
PUBLIC_RELAY_ENDPOINT=https://relay.example.com
ALLOWED_ORIGINS=https://relay.example.com
```

密码 hash 在可信终端生成：

```sh
make hash-password
```

### Debian systemd

```sh
sudo useradd --system --home-dir /opt/lay --shell /usr/sbin/nologin lay
sudo install -d -o lay -g lay -m 0755 /opt/lay
sudo install -d -o root -g root -m 0755 /etc/lay
sudo install -d -o lay -g lay -m 0700 /var/lib/lay
sudo install -o lay -g lay -m 0755 lay-relay /opt/lay/lay-relay
sudo install -o root -g root -m 0600 relay.env /etc/lay/relay.env
```

`/etc/systemd/system/lay-relay.service`：

```ini
[Unit]
Description=Lay Relay
After=network-online.target
Wants=network-online.target

[Service]
User=lay
WorkingDirectory=/opt/lay
EnvironmentFile=/etc/lay/relay.env
UMask=0077
ExecStart=/opt/lay/lay-relay
Restart=always
NoNewPrivileges=true
LimitNOFILE=4096

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now lay-relay
curl http://127.0.0.1:8080/healthz
```

生产环境建议由反向代理提供 HTTPS/WSS。

## Host

Host 只向 Relay 发起出站连接。第一次启动会打印机器码，绑定成功后把 Host credential 保存到系统配置目录。

```sh
RELAY_URL=https://relay.example.com
CONNECTOR_ADAPTER=pi
PI_EXECUTABLE=/absolute/path/to/pi
PI_MODEL=provider/model
HOST_LOCAL_HOST=127.0.0.1
HOST_LOCAL_PORT=8790
```

macOS Host 运行期间会调用 `caffeinate -i -s`：阻止空闲休眠，并在接通电源时阻止系统休眠。用户主动睡眠、合盖和系统强制休眠不受保证。

本机管理页只监听 loopback：

```text
http://127.0.0.1:8790/
```

## Android APK

CI 当前生成使用 debug keystore 签名的 APK，适合内测安装：

```sh
adb install -r lay-android-debug.apk
```

正式发布需要单独配置 release keystore。不要把 keystore、密码或签名属性提交到仓库。

## 升级与回滚

1. 在本地或 CI 构建并验证新产物。
2. 备份当前二进制和环境文件。
3. 原子替换二进制。
4. 重启服务并检查 `/healthz`、Host 在线状态和管理页。
5. 失败时恢复上一版本二进制。

Host 状态文件和 Relay SQLite 不应随二进制一起覆盖。
