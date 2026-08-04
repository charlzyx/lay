# Lay Expo Client

Lay 的 Expo 客户端，当前支持 Android 和 Web，共用一套界面与 WebSocket/Pi RPC 协议。iOS 暂不处理。

## 页面

- 项目：管理 Host 上的项目与会话。
- 会话：按设备、项目筛选；已停止会话会恢复 Pi 进程后再打开。
- 聊天：流式 Markdown、会话历史、图片提示和停止生成。
- 我的：账号、设备、Relay、主题和指纹登录。

Android 开启「指纹登录」后，保存的登录 Session 由系统 Keystore 保护；下次启动使用系统生物识别或设备凭据登录。选择「改用账号密码」才显示凭据输入。

图片提示要求 Host 的 `PI_MODEL` 声明 image 输入能力，例如 `combo/coder`；仅文本模型会由 Pi 自动省略图片内容。
Host 当前仍由 `lay-connector` 运行 Pi adapter，并以 `--no-tools` 启动 Pi。

Relay 入口不再固定。构建时可通过 `EXPO_PUBLIC_RELAY_URL` 指定新公网地址；未设置时，用户在登录页或「我的」页填写 Relay 地址：

```sh
EXPO_PUBLIC_RELAY_URL=https://relay.example.com pnpm --filter @lay/mobile web:build
```

Android Token 存在 Keystore-backed SecureStore；Web 端暂存在浏览器本地存储。

## 环境

推荐 Node 22，不改全局 Node：

```sh
export PATH="$HOME/.znvm/versions/v22.22.2/bin:$PATH"
export npm_config_registry=https://registry.npmmirror.com
export HTTP_PROXY=http://127.0.0.1:7897
export HTTPS_PROXY=http://127.0.0.1:7897
```

Android：

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
```

## 安装和检查

从仓库根目录执行：

```sh
pnpm install
pnpm --filter @lay/mobile typecheck
pnpm --filter @lay/mobile exec expo config --type public
```

## Android

```sh
pnpm --filter @lay/mobile start
adb reverse tcp:8081 tcp:8081
```

首次生成/安装原生应用：

```sh
cd apps/mobile
npx expo prebuild --platform android --no-install
cd android
./gradlew installDebug
```

## Web

开发：

```sh
pnpm --filter @lay/mobile web
```

静态构建：

```sh
pnpm --filter @lay/mobile web:build
```

输出目录是 `apps/mobile/dist-web`。

## 协议边界

客户端连接 `/v1/tunnels`，发送 `tunnel.open`。项目和会话使用 Host 的 Pi Bridge 命令：`projects.list`、`sessions.list`、`session.create`、`session.resume`、`session.attach`。附着成功后客户端发送 Pi RPC `get_messages` 恢复历史；聊天使用 `prompt`、`abort` 和 `get_state`。Relay 仍只负责透明转发，Host 当前以 `--no-tools` 启动 Pi。
