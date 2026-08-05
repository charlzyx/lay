# 使用说明

本文简要说明账号、Host、项目和会话的日常使用。

## 登录

打开 Relay 管理端、Android App 或 Expo Web，填写同一个 Relay 地址，然后使用账号密码登录。

Android 可以使用系统生物识别解锁本地保存的账号 Session。生物识别不是服务器凭证。

## Android 版本与更新

Android 的 `versionName` 来自 `apps/mobile/package.json`，tag 必须是相同版本的 `v<version>`。每次 CI 构建以 GitHub Actions run number 生成递增 `versionCode`。常规分支构建与 tag Release 都产出自包含 JS bundle 的 `app-release.apk`，无需 Metro 服务。

App 会后台检查 GitHub 最新稳定 Release；“我的”页显示当前版本和构建号。发现更新后下载对应 `*-release.apk` 并交给 Android 系统安装确认，系统的安装来源授权与覆盖确认不可静默绕过。

## 绑定 Host

1. 在 macOS 或 Linux 上启动 `lay-connector`。
2. 首次启动会显示类似 `ABCD-EFGH` 的机器码。
3. 在管理端或 App 的设备区域输入机器码。
4. 确认后等待 Host 上线。

绑定完成后可以查看在线状态、重命名或撤销 Host。撤销后必须重新配对。

## 管理项目

项目代表 Host 上一个已经存在的绝对目录。

1. 选择在线 Host。
2. 输入 Host 本机的绝对路径。
3. 添加项目。

Relay 不保存项目路径；项目只保存在 Host 状态文件中。

## 管理会话

### 创建与模型

在指定项目下创建会话。创建面板先从所选 Host 请求可用模型；可选择模型和思考强度。Host 启动持久 Pi RPC 进程时使用这些选项，随后以 Pi 返回的实际 `get_state` 为准显示和保存。

### 上下文与压缩

会话内可查看 Pi 的上下文用量（已用 token、上下文窗口和百分比）。需要时可手动压缩上下文；Pi 的响应会给出压缩前 token 和预计压缩后的 token。

### 空闲休眠

会话在最后一次 Pi 输入、输出或附着后的 30 分钟自动停止 Pi RPC 进程，以释放 Host 资源。会话索引和 Pi 历史保留；下次轻触“恢复”会以相同 session ID、上次实际生效的模型和思考强度继续。

### 断线和恢复

客户端断开只会 detach，不会立即停止 Pi。重新连接后：

1. 选择原项目。
2. 选择运行中的会话并附着。
3. 调用 `get_messages` 恢复聊天历史。

### 停止、归档和继续

- “停止”结束当前 Pi RPC 进程，但保留会话索引和 Pi 历史。
- “恢复”用相同 session ID、已保存的模型和思考强度重新启动 Pi。
- “归档”会停止当前 Pi 进程并隐藏为归档状态，但不会删除 Pi 历史；归档会话不能恢复或附着。
- “取消归档”只恢复可用状态，不会自动启动 Pi；之后可手动恢复。
### 发现已有 Pi 历史

发现操作必须先选择一个项目。Host 只扫描这个项目对应的 Pi session 目录。

发现的历史不会自动暴露给远端。用户点击“导入”后，它才进入 Lay 会话列表；之后可以恢复和附着。

## Relay 管理端

Relay 根路径提供单页管理端：

```text
https://relay.example.com/
```

页面包括：

- 当前账号
- Host 配对与设备管理
- 在线 Host 的项目和会话
- GitHub 项目入口

## Host 本机管理页

设置 `HOST_LOCAL_PORT` 后可打开：

```text
http://localhost:8790/
```

它只允许本机访问，可查看：

- Relay 连接和 Host ID
- 活动 tunnel 数
- 项目目录
- 运行或停止的 Pi 会话
- 指定项目下发现的 Pi 历史

本机页不要求账号密码，因为只绑定 loopback。

## 常见问题

### Host 离线

检查 Connector 是否运行、Relay 地址是否正确，以及 Host credential 是否被撤销。

### 登录返回 401

确认使用的是该 Relay 实例中的账号密码。不同 Relay 数据库的账号互不共享。

### 找不到历史会话

确认：

- 已先添加正确的项目目录
- Pi session header 中的 `cwd` 与项目真实路径一致
- `PI_CODING_AGENT_DIR` 与 Pi 实际使用的配置目录一致
- 会话尚未导入 Lay

### 明文连接警告

HTTP/WS 不加密。正式部署应使用 HTTPS/WSS。
