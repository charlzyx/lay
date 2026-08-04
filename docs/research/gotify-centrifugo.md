# Research: Gotify / Centrifugo 能否替代 Lay

## Summary

**结论：两者都不能直接替代 Lay。** Gotify 是“应用向用户设备推送通知”的成品，方向和数据模型都不符合透明双向 tunnel；Centrifugo 是更接近底层需求的通用实时消息服务器，但它提供的是 pub/sub、RPC 和 presence，不提供账号、设备配对、持久设备归属，也不保持任意 WebSocket 的原始 frame 语义。若目标就是当前 Lay 的“浏览器/Android ↔ 公网 relay ↔ 仅出站 Mac Connector”及完整账户设备管理，建议继续 **make**；若未来还需要大规模 fan-out/presence，可把 Centrifugo 当基础设施组件，而非替换品。

## 决策表

| 能力 | Gotify | Centrifugo | 对替代 Lay 的判断 |
|---|---|---|---|
| 用户注册/登录 | 有持久用户、密码登录；**无公开自助注册流程**，管理员创建用户 | 无账户库、密码、注册/登录；应用签发 JWT 或通过 connect proxy 鉴权 | Gotify 只部分命中；Centrifugo 必须另建身份服务 |
| 设备归属、注册/配对、撤销 | `Client` 属于用户并有 token，但语义是通知接收端；无设备证明/配对协议。删除 client 可撤销 token | `client` 是一次连接的临时 ID；`user` 是 JWT 的字符串 subject；无持久设备实体和配对/撤销 CRUD | 两者都需业务层实现 |
| 双向消息 | 核心链路为 Application POST → Server → Client stream，非对等 tunnel | 支持 client publish、RPC、send、server publication；权限受配置/JWT/proxy 控制 | Centrifugo 可承载业务消息，但不是透明 relay |
| text/binary frame 保真 | 消息是 `message` 字符串、可选 `title/priority/extras` JSON；不支持透传任意 binary WS frame | JSON/Protobuf 是 **Centrifuge 协议 envelope**；Protobuf transport 可使用 binary WS frame、publication data 为 bytes，但不会保留上游 text/binary frame 边界/类型 | 两者均不满足透明 tunnel |
| 任意 tunnel 生命周期 | 无 tunnel、反向连接、每 tunnel data socket | 有 channel/RPC，不提供 Lay 式 control/request/ready/data、双端联动关闭和 tunnel 级 backpressure | Centrifugo 需要较厚适配层 |
| Android | 官方 app 是 Gotify 通知客户端，不是任意远程控制/tunnel 客户端 | 官方 Java SDK 支持 Android，是协议 SDK，不是可直接使用的通用远程客户端 | 都要开发新的 Android 产品客户端 |
| Web UI | 可登录，管理消息、应用、客户端；管理员可管理用户 | Admin UI 用于运维观察/调试节点、连接、频道等，不是终端用户/设备管理后台 | 都不能交付完整配对/撤销产品流程 |
| SQLite/资源 | 默认 SQLite，也支持 PostgreSQL/MySQL；单 Go 服务，适合小型自托管 | 默认内存 engine；规模化 history/presence 通常用 Redis，且无账户 SQL 数据；Go 单二进制 | Gotify 运维最简单，但能力不合；Centrifugo 本体轻，业务服务/DB 仍需自建 |
| HTTPS | 服务端可配 TLS，也常置于反代后；公网 token/Basic Auth 必须使用 HTTPS/WSS，Android 对明文/证书另有限制 | 内建 TLS 或反代均可；公网 JWT/API key 与 WS 应使用 HTTPS/WSS | 均不能把 TLS 视为可选安全项 |
| 许可 | Server 与 Android 均为 MIT | Centrifugo OSS 为 Apache-2.0；另有独立商业 Centrifugo PRO | 均允许改造分发，需保留许可/NOTICE；不要把 PRO 能力算入 OSS |
| 改造成本 | **很高且逆架构** | **中高**：可复用连接、重连、鉴权钩子、pub/sub/RPC，但账户设备域和 tunnel 语义仍自建 | 当前小型 Lay 继续自研更直接 |

## Findings

1. **[阻断] Gotify 的“client/application”不是远程设备与双向会话。** 官方 API 定义的 application token 用来创建消息，client token 用来接收/删除消息；WebSocket `/stream` 是服务端向客户端发送 `Message` 的通知流。`Application` 和 `Client` 虽都归属 user，但它们表达发送方应用与通知接收方，而不是一对可双向传输的 tunnel endpoint。因此宣传中的 “send messages to your devices” 应理解为通知推送，不能外推成通用 relay。[官方 API 文档](https://gotify.net/api-docs)；[Server 仓库](https://github.com/gotify/server)；[消息 API 源码目录](https://github.com/gotify/server/tree/master/api)

2. **[阻断] Gotify 不支持透明 text/binary WebSocket tunnel。** 官方消息模型是结构化通知：正文为字符串，并带 title、priority、extras；extras 仍是 JSON 扩展。即使客户端通过 WebSocket 收取，收到的也是序列化 `Message`，没有任意二进制 payload、原始 opcode、frame 边界、半关闭或对端断开语义。[Message 模型源码](https://github.com/gotify/server/tree/master/model)；[Message Extras 官方文档](https://gotify.net/docs/msgextras)

3. **[高] Gotify 有账号与归属，但不等于所需 IAM/配对。** Server 保存 user，并用 Basic Auth 处理用户 API；client/application 使用各自 bearer-like token。管理员可以创建/删除用户，登录用户可管理自己名下的 applications/clients；官方产品流程没有公开自助注册、Mac 设备证明、扫码/一次性码配对、配对批准或按设备会话撤销。删除 client/token 能起到粗粒度撤销作用，但若拿它改造成 Connector 身份，需要另建注册状态机、权限模型和审计。[官方 API 文档的 Users/Clients/Applications](https://gotify.net/api-docs)；[认证源码](https://github.com/gotify/server/tree/master/auth)

4. **[高] Gotify Android 不是“通用远程客户端”。** 官方 Android app 的定位是连接 Gotify、展示通知及按 extras 执行动作；它没有选择 Mac、建立任意双向 tunnel、转发 binary frame 的 UI/协议。可 fork（MIT），但实质会重写传输和产品层，保留下来的主要是登录、后台连接、通知展示。[官方 Android 仓库](https://github.com/gotify/android)；[Android README](https://github.com/gotify/android/blob/master/README.md)

5. **[中] Gotify 的部署简单是真实优势，但不能补偿模型错位。** 官方配置支持 SQLite、PostgreSQL、MySQL，默认配置使用 SQLite；Server 是 Go 项目并提供容器/二进制。插件机制主要扩展消息处理，并不会自动把单向消息 API 变成帧级代理。公网部署应在内建 TLS 或可信反代后使用 HTTPS/WSS；否则 Basic Auth 和长效 token 可被窃取。[配置文档](https://gotify.net/docs/config)；[插件文档](https://gotify.net/docs/plugin)；[Server LICENSE（MIT）](https://github.com/gotify/server/blob/master/LICENSE)

6. **[阻断] Centrifugo 的 user/client/channel 也不是持久账户/设备模型。** 官方明确把认证交给应用：应用签发连接 JWT，`sub` 提供 user ID；或使用 connect proxy。Centrifugo 不保存密码和注册资料。连接建立时的 client ID 标识连接/session，而不是可配对、可长期管理的物理设备。要满足 Lay，需要另建用户表、登录/session、device/connector 表、配对凭据轮换、撤销与审计，并在 JWT claims 或 proxy 中落实授权。[认证文档](https://centrifugal.dev/docs/server/authentication)；[Proxy 文档](https://centrifugal.dev/docs/server/proxy)；[Client protocol](https://centrifugal.dev/docs/server/client_protocol)

7. **[高] Centrifugo 确实双向，但营销中的“real-time messaging”不是透明字节隧道。** 客户端可 subscribe/publish，也有 RPC 和异步 send；服务端可发布消息。不过每个操作都经过 Centrifuge command/reply/push 协议及 channel 权限检查。客户端 publish 往往还需显式允许、JWT capability 或 publish proxy。它解决的是业务事件传送，不是把 Browser WS 与 Connector WS 拼接。[Client API](https://centrifugal.dev/docs/transports/client_api)；[Server API](https://centrifugal.dev/docs/server/server_api)；[Publish proxy](https://centrifugal.dev/docs/server/proxy#publish-proxy)

8. **[阻断] “支持 binary WebSocket/Protobuf”不等于 binary frame 透明。** 官方 WebSocket transport 可选 JSON 或 Protobuf；Protobuf 模式使用二进制 WebSocket 消息，底层 protocol 的 `Publication.data` 是 bytes。但这是协议编码能力：payload 外仍有 command/push envelope，文本输入可能编码为 bytes，原始 opcode、message/frame 分段及 close code 不构成受保证的端到端透明语义。若在 data 中再封装 `{tunnelId, kind, payload, seq}`，可以承载 binary，却已经是自定义 tunnel 协议。[WebSocket transport](https://centrifugal.dev/docs/transports/websocket)；[官方 protocol protobuf 定义](https://github.com/centrifugal/protocol/blob/master/client.proto)

9. **[高] 用 Centrifugo 搭 Lay 仍需实现关键控制面和数据面。** 可将 Mac Connector 作为仅出站 Centrifugo client，以私有 channel 接收 tunnel request，再 publish/RPC 回传数据；但还必须自行解决：每设备 channel ACL、防猜测与跨租户订阅、request/accept/ready 状态机、每 tunnel 顺序与关闭、慢消费者/有界队列、payload 与并发限制、断线 generation、防重放、connector 在线状态，以及浏览器 Origin/CSRF 边界。RPC 适合短请求，不应被误当成长寿命任意流。相较当前 Lay 已有的 control/data socket，这通常增加协议层而非删代码。[Channel 文档](https://centrifugal.dev/docs/server/channels)；[Presence 文档](https://centrifugal.dev/docs/server/presence)；[Client protocol](https://centrifugal.dev/docs/server/client_protocol)

10. **[高] Centrifugo Admin UI 是运维面，不是用户设备后台。** 官方 Admin UI 面向管理员查看节点、连接、频道/订阅和执行诊断操作；由于 OSS Server 本身没有账户与 device 数据，它自然无法提供注册、设备归属、配对批准、token 轮换/撤销等业务 CRUD。这些页面和 API 都要由 Lay 自己提供。[Admin UI 文档](https://centrifugal.dev/docs/server/admin)

11. **[中] Centrifugo 的轻量与扩展性成立，但总体栈未必更轻。** 默认 memory engine 可单节点运行；需要跨节点 broker、持久 history/presence 时通常引入 Redis 等 engine。它没有 SQLite 用户库，因为它根本不负责账号/设备持久化；补齐需求仍需业务 API 与数据库。对当前小规模点对点 tunnel，Centrifugo 的集群/fan-out 优势尚无明确收益。[Engine 文档](https://centrifugal.dev/docs/server/engines)；[Centrifugo 仓库](https://github.com/centrifugal/centrifugo)

12. **[中] Android 只有开发 SDK，不是现成远程产品。** 官方 `centrifuge-java` 支持 Java/Android 客户端协议，可复用连接、订阅、RPC 等；仍须编写远程控制 UI、登录/token 获取、设备选择、tunnel multiplex、binary 编解码、前后台策略。不能把“有 Android SDK”计为“已有 Android 客户端”。[官方 centrifuge-java](https://github.com/centrifugal/centrifuge-java)

13. **[低] TLS 与许可均不是选型阻碍，但边界需写清。** Centrifugo 可直接配置 TLS 或放在 TLS 反代后；公网必须用 HTTPS/WSS 保护 JWT、API key 与数据。OSS 仓库为 Apache-2.0；官方另售 PRO，评估时不能把 PRO 功能默认为开源版本能力。[TLS 文档](https://centrifugal.dev/docs/server/tls)；[OSS LICENSE](https://github.com/centrifugal/centrifugo/blob/master/LICENSE)；[PRO 官方页面](https://centrifugal.dev/pro)

## Make / Buy 建议

- **Gotify：不买、不 fork。** 除非需求降级为“Mac/服务向用户手机发通知”，否则其单向通知模型与 tunnel 是根本错配。可以作为旁路告警渠道，但不应进入核心数据链路。
- **Centrifugo：当前不替换；有规模诉求时再做 PoC。** 当需求转成大量在线用户、频道 fan-out、presence、跨节点 broker 时，可购买/采用它作为 realtime substrate；身份、设备、配对和 tunnel gateway 仍由 Lay 持有。
- **Lay：继续 make。** 现有专用协议直接对应仅出站 Connector、每 tunnel data socket、text/binary 保真和联动关闭。下一阶段应把投入放在用户/设备域：账户与 session、设备公钥/凭据、一次性配对、token 轮换撤销、审计、Android 协议库，而非先替换 relay。
- **若必须验证 Centrifugo**：限定一个 2–3 天 spike，只验证 Protobuf payload 的 binary round-trip、单 channel 顺序、慢消费者行为、断线重订阅/重复消息、10 个并行 tunnel 的内存与延迟；验收仍以 Lay frame 语义为准，不能只以“消息能到达”为准。

## Sources

### Kept

- [Gotify Server official repository](https://github.com/gotify/server) — 代码、模型、API、配置与许可的一手来源。
- [Gotify official API docs](https://gotify.net/api-docs) — 核对 user/application/client、token 与 stream 的实际接口。
- [Gotify Android official repository](https://github.com/gotify/android) — 核对官方 Android 客户端真实用途。
- [Centrifugo official documentation](https://centrifugal.dev/docs/getting-started/introduction) — 核对认证、协议、transport、engine、proxy 与 Admin UI。
- [Centrifugo official repository](https://github.com/centrifugal/centrifugo) — OSS 范围、实现与许可。
- [Centrifugal protocol `client.proto`](https://github.com/centrifugal/protocol/blob/master/client.proto) — binary/data/envelope 的直接协议证据。
- [Official centrifuge-java](https://github.com/centrifugal/centrifuge-java) — Android 能力边界。

### Dropped

- 第三方“Gotify vs Centrifugo”比较站、部署博客 — 多为 SEO/二手概括，无法证明协议语义。
- Docker 镜像大小、未注明版本的内存数字 — 构建参数与负载差异大，不足以支持 make/buy。
- 非官方 Android 客户端与社区 tunnel 示例 — 不能代表上游支持或维护承诺。

## Gaps / residual risks

- 未做运行时 benchmark；“轻量”仅依据架构和依赖，不能给出同负载的 RAM/CPU 定量排序。
- 未对 Centrifugo PRO 做商业报价或功能审计；任何依赖 PRO 的选择需单独核对合同、版本和 SLA。
- Centrifugo/Gotify 会继续演进；实施前应锁定具体 release，再以该 tag 的配置 schema、LICENSE 和协议文件复核。
- Protobuf 能承载 bytes 已由协议定义确认，但是否满足 Lay 对 fragment、close code、背压与严格顺序的全部约束，必须用上述 PoC 验证；默认不应假设等价。
