# Lay

Lay 通过公网 Relay，把手机或浏览器连接到用户自己电脑上的 coding agent。Host 只主动向外连接，不需要暴露公网端口，也不占用手机的 VPN。

```text
Mobile / Web ──WebSocket──> Relay <──WebSocket── Host <──local──> Agent Endpoint
```

## 核心能力

- 账号登录、短机器码配对和 Host 管理
- Host 在线状态、重命名和撤销
- Host 上的项目目录管理
- 持久 Pi RPC 会话，客户端断线后继续运行
- 指定项目后发现并显式导入已有 Pi 会话
- Relay Web 管理端和 loopback-only Host 本机管理页
- Android / Web 共用 Expo 客户端
- Relay 保持协议无关，可继续接入 ACP 或其他 Agent Endpoint

## 界面预览

### 客户端

| 登录 | 工作台 | 会话列表 |
| --- | --- | --- |
| ![](screenshots/login.jpg) | ![](screenshots/workspace.jpg) | ![](screenshots/chat-list.jpg) |

| 会话筛选 | 新建会话 | 新建项目 |
| --- | --- | --- |
| ![](screenshots/session-filter.jpg) | ![](screenshots/new-chat.jpg) | ![](screenshots/new-project.jpg) |

| 会话配置 | 设备绑定 | 我的 |
| --- | --- | --- |
| ![](screenshots/chat-config.jpg) | ![](screenshots/device-bind.jpg) | ![](screenshots/me.jpg) |

| 聊天内联渲染（Mermaid / 表格） | 聊天内联 HTML |
| --- | --- |
| ![](screenshots/chat-inline-render.jpg) | ![](screenshots/chat-inline-html.jpg) |

### 管理端

| 远程管理登录 | 远程管理面板 | 远程项目 | 本机管理面板 |
| --- | --- | --- | --- |
| ![](screenshots/remote-admin-login.png) | ![](screenshots/remote-admin.png) | ![](screenshots/remote-projects.png) | ![](screenshots/local-host-dash.png) |

## 快速开始

### 1. 启动 Relay

准备管理员密码的 Argon2id hash：

```sh
make hash-password
```

配置环境变量并启动：

```sh
HOST=0.0.0.0 \
PORT=8080 \
LAY_DB_PATH=/var/lib/lay/identity.db \
BOOTSTRAP_ADMIN_USERNAME=admin \
BOOTSTRAP_ADMIN_PASSWORD_HASH='$argon2id$...' \
PUBLIC_RELAY_ENDPOINT=http://relay.example.com:8080 \
./lay-relay
```

管理端位于 `http://relay.example.com:8080/`。

### 2. 启动 Host

```sh
RELAY_URL=http://relay.example.com:8080 \
CONNECTOR_ADAPTER=pi \
PI_EXECUTABLE=/absolute/path/to/pi \
# 图片提示需要模型声明 image 输入能力，例如 combo/coder。
PI_MODEL=combo/coder
HOST_LOCAL_PORT=8790 \
./lay-connector
```

首次启动会显示 8 位机器码。登录管理端或 App 后输入机器码完成绑定。Host 本机管理页位于 `http://127.0.0.1:8790/`。

### 3. 使用客户端

在 Android 或 Web 客户端中填写 Relay 地址，登录账号，选择 Host 和项目，然后创建、恢复或导入会话。

更完整的操作见 [使用说明](docs/usage.md)。

## 文档

- [部署指南](docs/deployment.md)：构建产物、Relay systemd、Host 配置和升级
- [使用说明](docs/usage.md)：账号、配对、项目、会话和本机管理页
- [开发者指南](docs/development.md)：技术架构、组件边界、协议和本地开发
- [Host 项目与会话协议](docs/host-protocol.md)：App 与 Host Endpoint 的消息格式

## 构建与发布

本地验证：

```sh
gofmt -w cmd internal
go test ./...
go vet ./...
npm --prefix apps/mobile ci
npm --prefix apps/mobile run typecheck
```

GitHub Actions 会构建：

- Linux amd64 / arm64 Relay
- Linux amd64 / arm64 Connector
- macOS amd64 / arm64 Connector
- Android debug APK

推送 `v*` tag 会创建 GitHub Release，并上传压缩后的 Go 二进制、SHA-256 文件和 APK。详见 [部署指南](docs/deployment.md)。

## 安全说明

生产环境应使用 HTTPS/WSS。明文 HTTP/WS 会暴露密码、Session、提示词和模型输出。

不要提交以下内容：

- `.env` 和部署环境文件
- 密码、Token、API key 或 Host credential
- 私有 IP、端口映射和个人绝对路径
- Android 正式签名 keystore

当前 Android workflow 只生成 debug APK，不代表正式签名发布包。

## License

项目代码以仓库中的许可证文件为准。第三方依赖遵循各自许可证。
