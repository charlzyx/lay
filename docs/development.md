# 开发者指南

本文简要介绍 Lay 的技术架构、边界和本地开发方式。

## 技术架构

```text
Android / Web Client
        │ account Session + WebSocket
        ▼
      Relay
        │ opaque text/binary frames
        ▼
       Host
        │ local process stdin/stdout
        ▼
  Agent Endpoint (Pi RPC)
```

### Relay

Go 单二进制，负责：

- 账号登录和账号 Session
- 短机器码授权与 Host credential
- Host 在线状态
- control / tunnel / data WebSocket 配对
- 队列、流量边界、心跳、超时和断连清理

Relay 使用 SQLite 保存身份数据。运行中的连接和 tunnel 只保存在单进程内存中。

Relay 不理解项目、Pi RPC、ACP、提示词或模型输出。

### Host

Go 单二进制，主动连接 Relay，不暴露公网端口。负责：

- Host credential 保存与重连
- 项目目录和会话索引
- Pi RPC 进程生命周期
- attach / detach / stop / resume
- 按指定项目发现和导入现有 Pi 会话
- loopback-only 本机管理页

macOS 会启动 `caffeinate -i -s`，Connector 退出时同步释放。

### Agent Endpoint

当前 Endpoint 是 Pi RPC。Host 通过 LF JSONL 与 Pi 子进程通信。Relay 对这些帧完全透明。

后续可以增加 ACP Endpoint，而不改变账号、配对或 Relay tunnel。

### 客户端

`apps/mobile` 是 Expo Android/Web 客户端。Android 使用 Secure Store 保存账号 Session，并通过系统生物识别解锁。

App 侧对接顺序和消息格式见 [Host 项目与会话协议](host-protocol.md)。

## 目录

```text
cmd/lay-relay/          Relay 入口
cmd/lay-connector/      Host 入口
cmd/lay-hash-password/  Argon2id hash 工具
internal/relay/         Relay、身份 API、Web 管理端
internal/connector/     连接、配对、Pi 会话、本机管理端
internal/protocol/      Relay 控制协议
internal/store/         SQLite 身份存储
internal/auth/          密码和 Token
apps/mobile/            Expo Android/Web
apps/web/               早期 Vite Web 客户端
docs/                   文档与研究
.github/workflows/      CI 和 Release
```

## WebSocket 层次

- `/v1/control`：Host 长连接，接收 tunnel 请求
- `/v1/tunnels`：账号客户端入口
- `/v1/data`：Host 为每个 tunnel 主动创建的数据连接

Relay 控制协议固定 `version: 1`。Host 项目与会话协议当前通过 `bridge.ready` 声明 `version: 2`。

## 项目和会话

Host 状态文件只保存项目与会话索引，不复制 Pi 聊天内容。Pi 历史仍保存在 Pi session JSONL 中。

远端可见会话来源：

- 通过 Lay 创建
- 用户指定项目后发现，并显式导入

Host 不进行全局 Pi 历史扫描。导入前的会话不会出现在普通 `sessions.list` 中。

## 本地开发

需要 Go 1.23、Node.js 22、Android SDK 和 JDK 17。

```sh
go test ./...
go vet ./...

npm --prefix apps/mobile ci
npm --prefix apps/mobile run typecheck
npm --prefix apps/mobile run web:build
```

Android：

```sh
cd apps/mobile/android
./gradlew assembleDebug
```

长时间运行的开发服务建议放在 tmux 中。

## 添加 Endpoint

新增 Agent Endpoint 时：

1. 在 Host 中实现进程或本地网络适配。
2. 定义 tunnel 内的 Endpoint 协议。
3. 保持 Relay 帧透明。
4. 不把 Endpoint 配置写入 Relay SQLite。
5. 为断线、进程退出和恢复补充 E2E 测试。

## 测试

主要测试层次：

- auth/store 单元测试
- Relay 动态 Host 与账号隔离测试
- Host 项目、持久会话和 Pi 历史发现测试
- tunnel 断线重连 E2E
- Android 真机 ADB 验证

## 安全边界

- Relay 管理端需要账号 Session。
- Host 本机管理页只绑定并校验 loopback。
- Token 以 SHA-256 hash 保存，密码使用 Argon2id。
- Host credential 文件和 Host 状态文件权限为 `0600`。
- 不在日志中打印密码、Token、API key 或消息正文。
- 生产环境使用 HTTPS/WSS。

## 发布

CI workflow：

- `build-go.yml`
- `build-android.yml`
- `release.yml`

Go 使用 `CGO_ENABLED=0` 交叉编译。Android 当前只发布 debug APK；正式签名需要单独设计 Secret 和 keystore 流程。
