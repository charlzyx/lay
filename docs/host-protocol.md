# Host 项目与会话协议

客户端先按 Relay 协议创建 `/v1/tunnels` WebSocket。Relay 完成 tunnel 配对后，后续文本帧由 Host 处理，Relay 不解析本协议。

## 就绪

Host 发出：

```json
{"type":"bridge.ready","adapter":"pi","version":2,"mode":"projects"}
```

管理命令的 `id` 可为字符串或数字。对应响应会原样返回 `id`。

## 项目

项目是 Host 本机绝对目录的登记记录。路径只在 Host 上校验和保存。

### 列表

```json
{"id":"1","type":"projects.list"}
```

```json
{
  "id":"1",
  "type":"projects.list.result",
  "projects":[{
    "id":"project_...",
    "name":"lay",
    "directory":"/Users/me/github/lay",
    "createdAt":"2026-08-04T15:00:00Z",
    "sessionCount":1,
    "runningCount":1
  }]
}
```

### 添加

```json
{"id":"2","type":"project.add","name":"lay","directory":"/Users/me/github/lay"}
```

`name` 可省略，默认使用目录 basename。目录必须是 Host 上已存在的绝对目录；符号链接会解析为真实路径。

成功：

```json
{"id":"2","type":"project.added","project":{"id":"project_...","name":"lay","directory":"/Users/me/github/lay","createdAt":"..."}}
```

### 删除

```json
{"id":"3","type":"project.remove","projectId":"project_..."}
```

运行中的会话存在时拒绝删除。成功后返回：

```json
{"id":"3","type":"project.removed","projectId":"project_..."}
```

## 会话

会话元数据保存在 Host 的 `state.json`；Pi 的消息历史仍由 Pi 自己的 session 文件保存。手机断开只会 detach，不会立即停止 Pi；最后一次 Pi 输入、输出或附着后的 30 分钟，Host 自动停止 Pi 进程，保留会话供后续恢复。会话记录还持久化实际生效的 `model`、`thinkingLevel` 和可选 `archivedAt`；旧版 state 文件可继续加载。

### 可选模型

```json
{"id":"models","type":"models.list"}
```

Host 使用 `PI_EXECUTABLE --list-models` 查询可选项：

```json
{"id":"models","type":"models.list.result","defaultModel":"provider/id","models":[{"provider":"provider","id":"id","contextWindow":200000,"reasoning":true}]}
```

### 列表

列出某项目的会话：

```json
{"id":"4","type":"sessions.list","projectId":"project_..."}
```

`projectId` 必填。Host 不提供跨项目的会话列表。
```json
{
  "id":"4",
  "type":"sessions.list.result",
  "projectId":"project_...",
  "sessions":[{
    "id":"...",
    "projectId":"project_...",
    "directory":"/Users/me/github/lay",
    "createdAt":"...",
    "model":"provider/id",
    "thinkingLevel":"high",
    "running":true,
    "attached":false
  }]
}
```

### 发现并导入现有 Pi 会话

发现操作必须指定已登记项目。Host 只扫描该项目目录对应的 Pi session 目录，不进行全局扫描，也不会自动把发现的历史暴露为 Lay 会话。

```json
{"id":"discover","type":"sessions.discover","projectId":"project_..."}
```

```json
{
  "id":"discover",
  "type":"sessions.discover.result",
  "projectId":"project_...",
  "sessions":[{
    "id":"existing-pi-session-id",
    "projectId":"project_...",
    "directory":"/Users/me/github/lay",
    "createdAt":"...",
    "modifiedAt":"..."
  }]
}
```

客户端应让用户显式选择后再导入：

```json
{"id":"import","type":"session.import","projectId":"project_...","sessionId":"existing-pi-session-id"}
```

```json
{"id":"import","type":"session.imported","session":{"id":"existing-pi-session-id","projectId":"project_...","running":false}}
```

导入仅把会话索引加入 Host `state.json`，不会启动 Pi。之后发送 `session.resume` 才会用原 `sessionId` 恢复该 Pi 会话。

### 创建

```json
{"id":"5","type":"session.create","projectId":"project_...","model":"provider/id","thinkingLevel":"medium"}
```

`model` 和 `thinkingLevel` 可省略，后者仅允许 `off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`。Host 用请求选项启动 Pi；Pi 最终实际生效的模型和思考强度以成功的 `get_state` / 控制命令响应为准并持久化。

创建并启动 Pi RPC 进程：

```json
{"id":"5","type":"session.created","session":{"id":"...","projectId":"project_...","directory":"...","createdAt":"...","model":"provider/id","thinkingLevel":"high","running":true,"attached":false}}
```

### 恢复已停止会话

```json
{"id":"6","type":"session.resume","sessionId":"..."}
```

Host 使用会话持久化的模型、思考强度和同一个 Pi `--session-id` 重启进程，并返回 `session.resumed`。归档会话不可恢复或附着。

### 附着与脱离

```json
{"id":"7","type":"session.attach","sessionId":"..."}
```

```json
{"id":"7","type":"session.attached","session":{"id":"...","running":true,"attached":true}}
```

一个会话同时只有一个客户端附件。新的附件会接管会话并关闭旧附件所在的 tunnel。

```json
{"id":"8","type":"session.detach"}
```

关闭 WebSocket 的效果等同于 detach。两者都不会结束 Pi。

附着后，客户端应发送 Pi RPC `get_messages` 恢复完整消息列表：

```json
{"id":"history","type":"get_messages"}
```

随后可发送 `prompt`、`abort`、`get_state`、`get_messages`、`set_model`、`get_available_models`、`set_thinking_level`、`get_available_thinking_levels`、`get_session_stats` 和 `compact`。Pi RPC 事件与响应不改写，直接经 Relay 转发。`get_session_stats` 成功响应中的 `data.contextUsage` 包含 `tokens`、`contextWindow`、`percent`；`compact` 成功响应包含 `tokensBefore`、`estimatedTokensAfter`。

Pi 进程默认加载其已配置的工具、扩展、技能和项目上下文，并以自动批准模式运行；Relay 账号与 tunnel 鉴权仍是访问前提。

### 停止和归档

```json
{"id":"9","type":"session.stop","sessionId":"..."}
```

停止只结束 Pi 进程，保留可恢复的会话：

```json
{"id":"9","type":"session.stopped","sessionId":"..."}
```

归档会先停止该会话的 Pi 进程，再持久化 `archivedAt`，但不删除索引或 Pi 历史：

```json
{"id":"10","type":"session.archive","sessionId":"..."}
{"id":"10","type":"session.archived","session":{"id":"...","running":false,"archivedAt":"2026-08-05T00:00:00Z"}}
```

取消归档只清除标记，不启动 Pi：

```json
{"id":"11","type":"session.unarchive","sessionId":"..."}
{"id":"11","type":"session.unarchived","session":{"id":"...","running":false}}
```

## 错误

```json
{"type":"bridge.error","id":"2","code":"PROJECT_INVALID","message":"directory does not exist"}
```

稳定错误码：

- `BAD_COMMAND`
- `UNAVAILABLE`
- `PROJECT_INVALID`
- `PROJECT_EXISTS`
- `PROJECT_NOT_FOUND`
- `PROJECT_BUSY`
- `SESSION_NOT_FOUND`
- `SESSION_NOT_RUNNING`
- `NO_SESSION`
- `PROCESS_START`

## Host 状态

默认路径：

- macOS: `~/Library/Application Support/lay/state.json`
- Linux: `~/.config/lay/state.json`

可通过 `HOST_STATE_PATH` 覆盖。文件权限为 `0600`，目录权限为 `0700`。该文件只存项目和会话索引，不存 Relay Host credential、账号 Session 或模型 API key。

## App 对接顺序

1. 通过 Relay 账号 API 登录并获取账号 Session。
2. `GET /v1/hosts` 选择一个在线 Host。
3. 打开 `/v1/tunnels`，首帧发送 `tunnel.open`。
4. 收到 `bridge.ready` 后发送 `projects.list`。
5. 用户选择项目后发送 `sessions.list`，不得请求跨项目会话列表。
6. 只有用户主动选择“发现本地历史”时才发送 `sessions.discover`。
7. 对发现项发送 `session.import` 后，它才成为远端可见的 Lay 会话。
8. 已停止会话先 `session.resume`；运行中会话直接 `session.attach`。
9. 附着成功后发送 `get_messages` 恢复聊天内容。
10. App 断线只 detach，不应自动发送 `session.stop`。

项目与会话都由 Host 管理。App 不应尝试推导 Pi session 文件路径，也不应把项目或会话数据写入 Relay。
