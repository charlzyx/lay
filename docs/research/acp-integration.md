# ACP 接入方案调研与设计

> 目标：把当前针对 API Agent（pi RPC）的特殊定制，转换为标准 [Agent Client Protocol (ACP)](https://agentclientprotocol.com/) 协议，覆盖 App 客户端（APK）与 lay-connector 两部分。

## 1. 当前整体架构

```text
Mobile / Web ──WebSocket──> Relay <──WebSocket── Host(lay-connector) <──local──> Pi(agent)
```

- **Relay**（`internal/relay`，Go）：公网转发。只做 tunnel 配对与文本帧转发，不解析业务协议。
- **Host / lay-connector**（`internal/connector`，Go）：
  - `controlLoop` 连接 Relay `/v1/control`，收到 `TunnelRequest` 后 `openData` 建 `/v1/data` 隧道；
  - `openData` 里根据 `CONNECTOR_ADAPTER` 进入 `runManagedPiTunnel`（每会话一个 WebSocket 处理）；
  - `piSessionManager`（`pi_sessions.go`）管理项目/会话元数据（`state.json`），并为每个会话拉起 `pi --mode rpc` 子进程（JSONL 走 stdin/stdout）。
- **客户端**（`apps/mobile`，Expo/RN）：
  - `domain/protocol.ts` 定义「lay 会话协议 + pi RPC 透传」消息；
  - `domain/dispatcher.ts` 把 pi 事件（`agent_start`/`message_update`/`turn_end`/`agent_settled`/`queue_update`）翻译成 UI 状态；
  - `domain/history.ts` 解析 `get_messages` 返回的会话历史。

当前**面向 API Agent 的定制**都集中在连接器与会话之间：

| 类别 | 现有定制（pi RPC 透传） |
| --- | --- |
| 会话 | `session.create` / `session.resume` / `session.attach` / `session.stop` / `session.archive` / `session.delete` / `sessions.list` / `sessions.discover` / `session.import` |
| 项目 | `projects.list` / `project.add` / `project.remove` |
| 对话 | `prompt`（含图片、`streamingBehavior` steer/followUp）/ `abort` / `get_messages` / `get_state` |
| 模型/思考 | `set_model` / `get_available_models` / `set_thinking_level` / `get_available_thinking_levels` |
| 上下文 | `compact` / `get_session_stats` / `queue_update` |
| 文件 | `file.read` |
| 事件 | `agent_start` / `message_update`(text/thinking/toolcall) / `turn_end` / `agent_settled` / `queue_update` |

## 2. ACP 协议要点（v1，JSON-RPC 2.0 over stdio）

- **传输**：JSON-RPC 2.0，每条消息一行（`\n` 分隔），UTF-8。
- **Agent（被 client 调用）方法**：`initialize`、`authenticate`、`session/new`、`session/load`、`session/list`、`session/resume`、`session/close`、`session/delete`、`session/prompt`、`session/cancel`、`session/set_mode`、`session/set_config_option`、`fs/read_text_file`、`fs/write_text_file` 等。
- **Agent→Client 通知**：`session/update`（`sessionUpdate` 取值：`plan`、`agent_message_chunk`、`agent_thought_chunk`、`user_message_chunk`、`tool_call`、`tool_call_update`、`config_option_update`、`session_info` 等）。
- **内容块 ContentBlock**：`text` / `image` / `audio` / `embeddedResource`，与 MCP 结构兼容。
- **能力协商**：`initialize` 返回 `protocolVersion` 与 `agentCapabilities`（`loadSession`、`sessionCapabilities.list/delete/resume/close`、`configOptions`、`auth` 等）。
- **会话配置**：`configOptions`（模型、思考强度等可作为 select 选项暴露），`session/set_config_option` 切换。
- **可扩展性**：任意消息带 `_meta`，或使用 `ExtRequest`/`ExtNotification`（`agentclientprotocol.com/protocol/extensibility`）承载 ACP 未覆盖的定制。

## 3. 定制 → ACP 映射表

| 现有定制 | ACP 标准映射 | 说明 |
| --- | --- | --- |
| `session.create` | `session/new`（`cwd` + MCP servers） | 返回 `sessionId` |
| `session.resume` | `session/resume`（`sessionId`） | 需要 `sessionCapabilities.resume` |
| `session.attach`（重新接管） | `session/load`（`sessionId`） | 回放历史用 `session/update` 通知 |
| `session.stop` | `session/close` | 需要 `sessionCapabilities.close` |
| `session.archive` | 会话归档 | 用 `_meta` 或保留 lay 扩展方法 |
| `sessions.list` / `discover` / `import` | `session/list` | 需要 `sessionCapabilities.list` |
| `projects.*` | lay 自定义扩展 | ACP 无项目概念，保留 `lay/*` 扩展方法 |
| `prompt`（文本/图片） | `session/prompt`（`prompt: ContentBlock[]`） | 图片需 `promptCapabilities.image` |
| `prompt` steer/followUp 排队 | ACP 扩展 / `_meta` | 用 `plan` 或 `lay/queue_update` 扩展通知表达 |
| `abort` | `session/cancel` | 返回 `stopReason: cancelled` |
| `get_messages`（历史） | `session/load` 回放 | 内容以 `session/update` 重放 |
| `get_state`（model/thinkingLevel） | `session/new` 响应的 `configOptions` + `config_option_update` | — |
| `set_model` | `session/set_config_option` | 模型作为 config option |
| `set_thinking_level` | `session/set_config_option` | 思考强度作为 config option |
| `get_available_models` / `get_available_thinking_levels` | `session/new` 响应的 `configOptions[]` | 客户端据此渲染选择器 |
| `compact` | `ExtRequest`（如 `lay/compact`） | ACP 无上下文压缩标准 |
| `get_session_stats` / contextUsage | `ExtRequest`（如 `lay/session_stats`） | ACP 无标准 |
| `file.read` | `fs/read_text_file` | 标准方法 |
| `agent_start` / `message_update` | `session/update`：`agent_message_chunk` / `agent_thought_chunk` / `tool_call` | 文本与思考分别流式通知 |
| `turn_end`（工具结果） | `session/update`：`tool_call`（`status: completed/failed` + `content`） | — |
| `agent_settled` | `session/prompt` 响应（`stopReason: end_turn`） | 一轮结束的标志 |

## 4. 落地方式（推荐：连接器实现 ACP Agent 侧）

`lay-connector` 在 `runManagedPiTunnel` 之上实现 **ACP Agent 侧**（接收 JSON-RPC 请求、发 `session/update` 通知），内部仍用 pi `--mode rpc`：

```
Mobile(ACP Client) ──JSON-RPC/WS──> connector(ACP Agent) ──pi RPC/stdio──> pi
```

### 4.1 连接器（Go，`internal/connector`）
新增一个 ACP 处理入口（可复用现有 `runManagedPiTunnel` 的 WebSocket 帧循环）：
1. JSON-RPC 信封解析：`{"jsonrpc":"2.0","id","method","params"}` / 通知 / 响应。
2. `initialize`：返回 `protocolVersion=1`、`agentCapabilities`（`loadSession:true`、`sessionCapabilities:{list,resume,close}`、`configOptions`：模型、思考强度）、`agentInfo`。
3. `session/new` / `session/resume` / `session/list`：映射到 `piSessionManager` 的方法。
4. `session/prompt`：转成 pi `prompt`；把 pi 的 `message_update` 事件翻译为 `session/update` 通知（`agent_message_chunk`/`agent_thought_chunk`/`tool_call`），`agent_settled` 时返回 `stopReason`。
5. `session/cancel`：转成 pi `abort`，返回 `stopReason: cancelled`。
6. `session/set_config_option`：映射 `set_model` / `set_thinking_level`，并以 `config_option_update` 通知回显。
7. `fs/read_text_file`：复用现有 `readRemoteTextFile`。
8. 保留 lay 项目/会话归档等为 `lay/*` 扩展方法（`ExtRequest`），并把 `compact`/`queue_update`/`get_session_stats` 作为扩展。

### 4.2 客户端（TS，`apps/mobile`）
`domain/protocol.ts` 改为 ACP 客户端消息：
1. 发送 `initialize` → `session/new` / `session/resume`。
2. `session/prompt`（`ContentBlock[]`，文本 + 图片）。
3. 解析 `session/update` 通知：
   - `agent_message_chunk` → 追加 assistant 文本；
   - `agent_thought_chunk` → 追加 reasoning（已在 v0.1.14 增加展示）；
   - `tool_call` → 工具调用块；
   - `config_option_update` → 更新模型/思考强度。
4. `session/prompt` 响应（`stopReason`）→ 结束本轮流式。
5. `fs/read_text_file` → 远程文件渲染。
6. 历史：`session/load` 回放内容。

## 5. 实施建议与风险

- ACP 是**协议重写**，涉及 Go 连接器 + TS 客户端两侧、跨 WebSocket/stdio 两条链路，CI 只能验证编译，无法验证运行期协议正确性。
- 建议**分阶段**：
  1. 先接入 ACP 传输与 `initialize`/`session/new`/`session/prompt`/`session/update` 主链路（会话与对话）；
  2. 再补 `session/load` 历史回放、`session/cancel`、`fs/read_text_file`；
  3. 最后把模型/思考/压缩/排队等作为 `configOptions` 与 `lay/*` 扩展迁移。
- 每阶段建议用「本地启动 connector + pi」做一次真实对话联调，再发布到自动更新通道，避免未经验证的协议破坏现有 App。
- 注意：Relay 层协议无关，ACP 可直接在现有 `/v1/data` 隧道内承载，无需改 Relay。

## 6. 相关文档

- ACP 首页：https://agentclientprotocol.com/
- 协议 v1：https://agentclientprotocol.com/protocol/v1/overview
- 会话：https://agentclientprotocol.com/protocol/v1/session-setup
- 对话：https://agentclientprotocol.com/protocol/v1/prompt-turn
- 内容块：https://agentclientprotocol.com/protocol/v1/content
- 可扩展性：https://agentclientprotocol.com/protocol/v1/extensibility
- 传输：https://agentclientprotocol.com/protocol/v1/transports
- Agent 生态：https://agentclientprotocol.com/get-started/agents
