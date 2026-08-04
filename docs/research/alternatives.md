# Research: 更贴近 Lay 目标的成熟开源替代品

> 核查日期：2025-03-08。这里把“无需开入站端口”解释为 **Mac/被控端无需开入站端口**；任何自托管中继要供公网客户端访问，服务器仍至少要开放 HTTPS/WSS 入口。Lay 当前基线见 [`README.md`](../../README.md)：Mac Connector 仅主动连 Relay，浏览器经 WSS 跨网，但目前数据面只是 Echo，账号、设备配对和通用目标转发尚未实现。

## Summary

若需求核心是“浏览器登录后选设备并打开 Mac 终端”，**MeshCentral 是最接近、最可能显著减少开发量的成熟自托管替代品**：已有用户/设备组、设备邀请、出站 agent、浏览器终端和端口转发，Apache-2.0；其 Android 管理体验主要是浏览器，官方 Android 项目更偏“把 Android 作为被管设备”，并非成熟原生管理客户端。若核心是“把 Mac 上任意 TCP/HTTP 服务发布出去”，**frp 或 Chisel 只适合作为隧道数据面**，不会替 Lay 省掉账号、设备配对、Web/Android UI 和授权控制面的开发。

ShellHub（终端产品）方向很贴，但官方支持对象集中于 Linux/容器，不能据官方材料确认 macOS agent 是受支持路径；RustDesk（远程桌面）具备 macOS/Android 客户端，但开源自托管 server 并不等于浏览器设备管理/终端产品。Guacamole 的连接发起点在 `guacd`，要求服务器能主动到达目标 SSH/RDP/VNC，直接违反 Mac 仅出站；Cloudflare Tunnel 很省开发但控制面不是自托管，私网访问方案还可能引入 WARP。

## Findings

### 1. 候选能力矩阵

符号：✅ 官方明确支持；△ 部分满足或需自行补齐；❌ 硬性不匹配；“Android 浏览器”只表示可尝试 Web UI，不等价于官方承诺的原生 Android 管理 app。

| 候选 | 许可证 / 自托管 | Mac 端仅出站 | Web / Android 客户端 | 账号、设备管理、配对 | 浏览器终端 / 通用隧道 | 入站要求与结论 |
|---|---|---:|---|---|---|---|
| **MeshCentral** | Apache-2.0；完整 server 自托管 | ✅ MeshAgent 连 server；支持 macOS agent | ✅ HTML5 Web；△ Android 管理主要靠浏览器，官方 Android Agent 是被管端 | ✅ 用户、设备组、邀请链接/安装 agent | ✅ 浏览器 terminal；✅ TCP 端口映射/网页中继；△ 不是任意透明 WebSocket 帧 relay | Mac 无需入站；server 开 443。**最佳整体替代** |
| **ShellHub** | Apache-2.0；自托管 | △ 架构是设备 agent 出站，但官方安装/支持材料以 Linux 为目标，macOS 不应视为已核实支持 | ✅ 浏览器终端；△ 无官方原生 Android 管理 app 证据 | ✅ 用户、namespace、设备注册/批准、SSH key | ✅ SSH/浏览器 terminal；❌ 非通用 TCP/透明 WS | server 需公网入口，设备侧出站。**终端方向近，但 Mac 支持是阻断项** |
| **Teleport Community Edition** | AGPL-3.0；可自托管，企业功能另售 | ✅ 节点经 reverse tunnel 回连 Proxy；macOS 有客户端/二进制，但把 Mac 长期作为受管 SSH node 的完整支持边界需实测 | ✅ Web UI/浏览器 SSH；△ Android 浏览器，无成熟官方原生管理 app | ✅ 本地用户/RBAC、join token；△ Device Trust 属商业能力边界 | ✅ 浏览器 SSH；△ application access，不是任意透明 WS relay | node 可仅出站到 Proxy，Proxy 开 443。**能力强但部署与概念明显偏重** |
| **RustDesk** | AGPL-3.0；开源 hbbs/hbbr 自托管 | ✅ 通常主动连 rendezvous/relay；直连会做 NAT hole punching，失败后 relay | △ macOS/Android 原生客户端；△ Web client 有官方构建文档但不是其最成熟主路径 | △ OSS server 主要是 ID/rendezvous/relay；Web console、address book、OIDC 等集中在 Server Pro | △ 远程桌面/文件/端口转发；❌ 不是浏览器终端或通用透明 WS 产品 | server 通常开放 21114–21119（按功能 TCP/UDP）；Mac 可不开放固定入站。**仅在远程桌面优先时入围** |
| **Apache Guacamole** | Apache-2.0；自托管 | ❌ `guacd` 主动连接目标 RDP/VNC/SSH | ✅ 纯 HTML5 浏览器，Android 可用浏览器 | ✅ Web 用户/连接/权限；❌ 无 endpoint agent 配对 | ✅ 浏览器 SSH terminal；❌ 非通用隧道 | Guacamole server 必须能入站访问 Mac 的 SSH/VNC 等端口。**硬性淘汰** |
| **frp** | Apache-2.0；自托管 | ✅ `frpc` 主动连 `frps`，支持 macOS | ❌ dashboard 是运维面，不是终端/设备客户端；无 Android 产品客户端 | ❌ 静态配置/token/OIDC 连接认证不等于多租户账号/配对 | ✅ TCP/UDP/HTTP/HTTPS/STCP 等；✅ transport 可用 WebSocket/WSS；△ 不提供浏览器终端 | Mac 无需入站；server 开 control 端口及各映射端口，HTTP(S) 可复用 vhost 入口。**最佳通用隧道基座之一，不是成品** |
| **Chisel** | MIT；自托管 | ✅ client 可建 reverse tunnel，macOS 可运行 | ❌ 无管理 Web/Android 客户端 | ❌ 仅 server auth/config | ✅ TCP + SOCKS5，经 HTTP/WebSocket 传输；❌ 无浏览器 terminal | Mac 仅出站；server 开一个 HTTP(S) 入口，反向端口在 server 监听。**比 frp 更小，但控制面全缺** |
| **rathole** | Apache-2.0；自托管 | ✅ client 主动连 server，跨平台 | ❌ 无 Web/Android UI | ❌ token/配置文件，不是账号与配对 | ✅ 高性能 TCP 转发；△ 有 TLS/Noise 等 transport，非浏览器透明 WS 产品 | Mac 仅出站；server control 与每项服务需监听。**极简 TCP 数据面，不是产品替代** |
| **Cloudflare Tunnel / Access** | `cloudflared` Apache-2.0；Cloudflare 控制面非自托管 | ✅ `cloudflared` 只建出站连接 | ✅ Web 应用；✅ Access 可提供 browser-rendered SSH；Android 浏览器可用 | ✅ SaaS 身份/策略；设备状态常与 WARP/MDM 体系结合 | ✅ HTTP/WS 发布；✅ browser SSH；△ 私网任意 TCP 常需 `cloudflared access` 或 WARP | Mac 无需入站；只需出站到 Cloudflare。**若坚持全自托管则硬性淘汰** |

### 2. 最值得 shortlist 的三条路径

1. **MeshCentral：先做一次替代性 PoC，优先级最高。** 官方仓库明确列出 web-based remote desktop、terminal、file management，支持 Windows/Linux/FreeBSD/macOS agent，并以 Apache-2.0 发布；其 user guide 覆盖用户、device groups、邀请链接、代理安装和端口映射。它直接覆盖 Lay 尚需开发的大部分控制面。PoC 应验证：Android Chrome 的终端键盘体验、macOS 权限/launch daemon、通过 Web relay 访问本机目标服务、反向代理下单端口 443 部署。 [官方仓库](https://github.com/Ylianst/MeshCentral) [官方文档站](https://ylianst.github.io/MeshCentral/) [官方 Android Agent 仓库](https://github.com/Ylianst/MeshCentralAndroid)

2. **frp：仅在产品差异点是“任意本机服务/协议映射”时作为数据面。** frp 的官方文档列出 TCP、UDP、HTTP、HTTPS、STCP/XTCP 等代理类型和 WebSocket/WSS transport；`frpc` 出站连接符合 Mac 网络约束。代价是 Lay 的用户体系、设备所有权/配对、浏览器 tunnel session 授权、Android UI、审计和资源限额仍要自己写，且按端口暴露服务与 Lay 当前“浏览器 WSS 按设备开 tunnel”的模型不同。 [官方仓库](https://github.com/fatedier/frp) [代理类型](https://gofrp.org/en/docs/features/) [WebSocket transport](https://gofrp.org/en/docs/features/common/network/network/)

3. **RustDesk：只在真实目标其实是 GUI 远程控制时选择。** 官方客户端覆盖 macOS 和 Android，自托管 OSS server 提供 ID/rendezvous/relay，客户端可 relay fallback；这能最快交付“Android 控 Mac 桌面”。但账号/控制台能力不能从 OSS `rustdesk-server` 自动推出，官方 Pro 文档把 web console、OIDC、address book 等作为 Pro 能力；同时它不是浏览器终端/通用隧道替代。 [OSS server](https://github.com/rustdesk/rustdesk-server) [自托管端口](https://rustdesk.com/docs/en/self-host/rustdesk-server-oss/install/) [Server Pro](https://rustdesk.com/docs/en/self-host/rustdesk-server-pro/) [Web client 构建](https://rustdesk.com/docs/en/dev/build/web/)

**条件性备选：** 若“只有 SSH 终端”且愿意另解 Mac 支持，可评估 ShellHub；若组织已经接受重型零信任访问平台与 AGPL，可评估 Teleport。二者都不应在未做 macOS daemon/休眠重连/权限测试前宣称满足 Mac connector 要求。 [ShellHub 仓库](https://github.com/shellhub-io/shellhub) [ShellHub 文档](https://docs.shellhub.io/) [Teleport 架构](https://goteleport.com/docs/reference/architecture/) [Teleport 许可证](https://github.com/gravitational/teleport/blob/master/LICENSE)

### 3. 明确的不匹配原因

1. **Guacamole 不是反向 agent 架构。** 官方架构说明浏览器连接 Guacamole web application，后者通过 `guacd` 再连接 RDP/VNC/SSH server；因此目标 Mac 必须对 `guacd` 网络可达并运行对应服务。它虽有优秀 HTML5 SSH 终端和权限模型，却不能解决 NAT 后 Mac 仅出站。 [Guacamole 架构](https://guacamole.apache.org/doc/gug/guacamole-architecture.html) [项目与许可证](https://guacamole.apache.org/)

2. **Cloudflare Tunnel 不是自托管替代品。** `cloudflared` 源码是 Apache-2.0，不代表 Cloudflare edge、Access 策略和账号控制面可自托管。官方 firewall 文档确认 tunnel 由 connector 发起出站连接；browser-rendered SSH 也是真实能力，但它绑定 Cloudflare Access。若访问 private network，官方主路径常引入 WARP client，这与“不依赖 VPN/TUN”的约束有冲突；只发布 named public hostname 则可不装 WARP。 [cloudflared 仓库](https://github.com/cloudflare/cloudflared) [Tunnel 防火墙/出站连接](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/deploy-tunnels/tunnel-with-firewall/) [Browser-rendered SSH](https://developers.cloudflare.com/cloudflare-one/applications/non-http/browser-rendering/)

3. **frp、Chisel、rathole 解决的是 transport，不是产品。** 三者均可让 Mac 主动连接公网 server；frp 功能最宽，Chisel 用 HTTP/WebSocket 承载 TCP/SOCKS，rathole 主打轻量 TCP。它们均没有可直接复用的多租户账号、设备认领/配对、Android 管理端或浏览器 terminal，因此若 Lay 的主要工作量在控制面，换隧道库不会显著减少开发量。 [Chisel 官方仓库](https://github.com/jpillora/chisel) [rathole 官方仓库](https://github.com/rapiz1/rathole)

4. **“支持 WebSocket transport”不等于“透明浏览器 WebSocket 产品”。** frp/Chisel 的 WebSocket 是 client-server 承载方式；浏览器不能据此直接获得一个受账号授权、按设备配对、保留应用 WS 语义的 UI/API。MeshCentral 的 WebSocket 也是其 agent/session 私有协议。若 Lay 要让自定义网页直接收发任意 text/binary frame，现成远程管理产品通常仍需适配层。

### 4. 建议决策

- **终端 + 设备管理为主：** 先用 MeshCentral PoC；成功则停止自研对应功能。
- **Android 原生远程桌面为主：** RustDesk PoC，同时先确认 OSS/Pro 边界和可接受许可证/商业成本。
- **任意 TCP/HTTP 服务穿透为主：** 保留 Lay 控制面时优先比较 frp；只需极简单入口 TCP/SOCKS 才考虑 Chisel；只需静态 TCP 才考虑 rathole。
- **必须浏览器透明 WebSocket + 自定义配对体验：** 没有发现同时满足全部条件的成熟开源成品；继续 Lay 是合理的，但应借鉴成熟项目而非硬套替代品。
- **可放弃自托管控制面：** Cloudflare Tunnel + Access 开发量最低；这是部署/供应商选择，不是开源自托管替代。

## Sources

### Kept

- [MeshCentral official repository](https://github.com/Ylianst/MeshCentral) — 官方功能、平台与 Apache-2.0 许可证入口。
- [MeshCentral official documentation](https://ylianst.github.io/MeshCentral/) — 架构、用户/设备组、agent、邀请和路由操作依据。
- [MeshCentral Android Agent](https://github.com/Ylianst/MeshCentralAndroid) — 澄清 Android 项目主要是被管理 agent，而非等同于管理客户端。
- [ShellHub official repository](https://github.com/shellhub-io/shellhub) 与 [documentation](https://docs.shellhub.io/) — SSH agent、设备与 namespace 模型；也用于识别 macOS 官方支持证据不足。
- [Teleport architecture](https://goteleport.com/docs/reference/architecture/) 与 [source license](https://github.com/gravitational/teleport/blob/master/LICENSE) — reverse tunnel 架构和 AGPL 许可边界。
- [RustDesk OSS server](https://github.com/rustdesk/rustdesk-server)、[OSS install/ports](https://rustdesk.com/docs/en/self-host/rustdesk-server-oss/install/) 与 [Pro docs](https://rustdesk.com/docs/en/self-host/rustdesk-server-pro/) — 区分开源 relay 与商业管理控制面。
- [Apache Guacamole architecture](https://guacamole.apache.org/doc/gug/guacamole-architecture.html) — `guacd` 到目标的连接方向是淘汰它的关键一手证据。
- [frp official repository](https://github.com/fatedier/frp) 与 [official docs](https://gofrp.org/en/docs/features/) — 协议、transport、平台和许可证。
- [Chisel official repository](https://github.com/jpillora/chisel) — HTTP/WebSocket 上 TCP/SOCKS reverse tunnel 和 MIT 许可证。
- [rathole official repository](https://github.com/rapiz1/rathole) — client/server TCP reverse proxy、transport 与 Apache-2.0 许可证。
- [cloudflared repository](https://github.com/cloudflare/cloudflared)、[firewall docs](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/deploy-tunnels/tunnel-with-firewall/) 与 [browser rendering docs](https://developers.cloudflare.com/cloudflare-one/applications/non-http/browser-rendering/) — 分别核实源码许可、仅出站连接和浏览器 SSH。

### Dropped

- **Pangolin/Newt** — 产品表面非常接近，但其站点连接技术与 WireGuard 用户态隧道关系紧密；在“不依赖 VPN/TUN”边界下容易造成语义争议，且没有比 MeshCentral/frp 更直接的结论，故不硬凑 shortlist。
- **zrok/OpenZiti** — 可自托管且有出站 overlay，但引入 OpenZiti overlay 身份网络，架构显著重于 Lay；Android 管理/浏览器终端也不是直接成品能力。
- **bore、sish、inlets** — 分别偏极简 TCP、SSH reverse tunnel 或存在商业版本边界；账号/设备/Web/Android 控制面缺失，和 Chisel/frp/rathole 重复。
- **第三方“best remote access”榜单与部署博客** — 未用于事实判断；许可证、连接方向和能力边界均尽量落到项目仓库/官方文档。

## Gaps

- 未做运行时 PoC，因此 **Android Chrome 软键盘/快捷键、Mac 睡眠唤醒重连、Apple Silicon 签名与后台权限** 仍需实机验证。
- MeshCentral 的“端口映射/网页中继”并不自动证明可透明承载 Lay 所需的任意 WebSocket text/binary frame；需用目标真实协议测试。
- ShellHub 的公开材料没有给出足够强的 macOS 受支持承诺；不能因 Go agent 可能可编译就认定生产支持。
- Teleport Community/Enterprise 功能边界会随版本变化，尤其 Device Trust、Access Requests、SSO；采用前应按锁定版本重新核对。
- RustDesk Web client 的成熟度和 OSS server 下的账号/设备管理体验需部署验证，不能用桌面/Android 客户端的成熟度代替。
- 各 Web UI 是否正式支持移动浏览器，官方承诺通常弱于桌面浏览器；“页面能打开”不等于合格 Android UX。
