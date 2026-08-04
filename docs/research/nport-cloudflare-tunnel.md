# NPort 与 Cloudflare Tunnel：Lay 的 HTTPS/WSS 入口调研

> 核查日期：2026-08-04。仅查阅本项目配置、NPort 当前公开源码/README/发布信息及 Cloudflare 官方文档。未连接或改动远程服务器；本文不含令牌、密码或其他凭据。

## 决策

**推荐：自有 Cloudflare Tunnel（`cloudflared`）→ 本机 `127.0.0.1:8080` Lay Relay。**

**不推荐：NPort 的公共后端 `api.nport.link` / `*.nport.link` 用作 Lay 生产 HTTPS/WSS 入口。**

原因很直接：两者的底层都依赖 Cloudflare Tunnel，均能绕过没有公网入站 443 的限制；但 NPort 将 Tunnel 创建、DNS、域名与运行凭据签发交由其运营者的 Worker 控制，且默认约 4 小时清理隧道。Lay 有账号、配对与长期 WSS 需求，应使用自己的 Cloudflare 账户、域名、DNS 和 Tunnel，而非第三方公共控制面。

已知同机有两条运营商转发入口（移动 `111.62.156.213:10101`、联通 `218.11.5.249:10104`）。它们不改变此结论：**Cloudflare Tunnel 由服务器主动向 Cloudflare 发起出站连接，不依赖任何入站端口映射，也不需要公网 IP 或开放 443。** 这两条映射可以保留作独立运维用途，但不应成为 Lay 的 HTTPS/WSS 生产入口。官方要求应验证的是服务器能否向 Cloudflare 的 7844/TCP 或 UDP 出站，而非映射端口能否接入。[Cloudflare Tunnel 配置：Firewall rules](https://developers.cloudflare.com/tunnel/configuration/#firewall-rules)

### DNS、证书与公网可达性是三件事

用户补充的环境现象是：Cloudflare DNS 与 Let's Encrypt 证书均已配置，但公网 `wss://` 仍连接失败。这个现象不能证明证书或 DNS 配置有问题，也不能证明公网 443 已可用：DNS 只把名称解析到目标，Let's Encrypt 证书只证明握手时服务端能提供受信任证书；浏览器建立 WSS 还必须能从公网实际连到该地址的 TCP 443，并由目标进程、反向代理和网络转发正确接收 TLS/HTTP Upgrade。运营商映射到 `10101`、`10104` 并不自动让公网 `443` 可达，且无法由 DNS 或证书补齐。

因此，在没有先证明公网 TCP 443 可达、反向代理正常接收并转发 WebSocket Upgrade 前，不应继续把问题归因于 Lay 或重复配置证书。此环境更应采用自有 Cloudflare Tunnel：它由服务器出站连接 Cloudflare，访问者连接 Cloudflare 边缘的 443，绕过源站公网 443 的可达性和运营商端口映射问题。Cloudflare 官方说明 Tunnel 不需要入站端口或公网 IP，并建议 origin 阻断入站流量。[Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/) [Firewall rules](https://developers.cloudflare.com/tunnel/configuration/#firewall-rules)

## Lay 当前条件

Relay 以普通 TCP `net.Listen`、`http.Server.Serve` 提供 HTTP/WS，本身不终止 TLS，默认 8080。[Relay 源码](../../internal/relay/relay.go#L162-L185) 浏览器与 Connector 使用 `/v1/tunnels`、`/v1/control`、`/v1/data` WebSocket 路由；README 明确规定公网 HTTP/WS 不能用于登录或配对，生产必须有可信 HTTPS/WSS 入口。[README](../../README.md#L1-L16) [TLS 边界](../../README.md#L83-L94)

推荐流量路径：

```text
浏览器 / Mac Connector ── HTTPS/WSS ──> Cloudflare Edge
                                           │
                    cloudflared ── 出站持久 Tunnel ──┘
受限服务器：cloudflared ── HTTP loopback ──> 127.0.0.1:8080 Lay Relay
```

TLS 在 Cloudflare 边缘终止；Tunnel 到本机 loopback 可为 HTTP。Cloudflare 官方支持把公开主机名路由到 HTTP 或 HTTPS origin。[Cloudflare Routing：支持协议](https://developers.cloudflare.com/tunnel/routing/#supported-protocols)

## NPort 的实际模型

NPort 是 `cloudflared` 的 CLI 封装和一个 Cloudflare Worker 控制面，并非独立的 TLS 网关或自有转发协议：

1. CLI 向 NPort 后端请求创建隧道；Worker 使用**其** Cloudflare 账户创建 Tunnel、在 `nport.link` 创建代理 CNAME，并把运行 Tunnel 所需凭据返回客户端。[架构数据流](https://github.com/tuanngocptn/nport/blob/main/docs/ARCHITECTURE.md#data-flow) [Worker 源码](https://github.com/tuanngocptn/nport/blob/main/server/src/index.ts)
2. CLI 启动 `cloudflared tunnel run --token … --url http://localhost:<port>`，本地 origin 是 HTTP。[客户端源码](https://github.com/tuanngocptn/nport/blob/main/src/binary.ts#L46-L66)
3. 用户访问 `https://<subdomain>.nport.link`；HTTPS/WSS 在 Cloudflare Edge 处理，再通过从运行 CLI 主机主动发起的 Tunnel 转发到本地服务。[NPort 架构图](https://github.com/tuanngocptn/nport/blob/main/docs/ARCHITECTURE.md#architecture-diagram)

所以 NPort **技术上可用**于没有公网入站端口的短期演示：运行 CLI 的主机只需出站联网。不过它只能转发该主机的本地服务；Relay 在受限服务器时，NPort 也必须常驻于该服务器。

### HTTPS/WSS 判断

- README 明确声明 Automatic HTTPS 和完整 WebSocket/SSE 支持。[NPort README](https://github.com/tuanngocptn/nport#-features)
- Cloudflare 官方确认代理 WebSocket 支持 SSL，且所有套餐可用，因此它能提供浏览器到 Cloudflare 的 `wss://` 握手。[Cloudflare WebSockets](https://developers.cloudflare.com/network/websockets/)
- 这不替代 Lay 的应用层保护。Cloudflare 说明 WebSocket 成功建立后 WAF 不再检查后续帧，边缘发布也可能中断已有 WebSocket；保留 Lay 的 Origin 限制、鉴权、ping/pong 与重连行为。[Cloudflare WebSockets](https://developers.cloudflare.com/network/websockets/)

## 为什么不使用 NPort 公共后端

| 证据 | 生产风险 |
| --- | --- |
| README 宣称用户无需账户、使用 `*.nport.link`。[NPort README](https://github.com/tuanngocptn/nport#what-is-nport) | 域名、DNS、WAF、Tunnel 生命周期不属于本项目；不能使用自有稳定域名。 |
| Worker 用运营者的账户/zone/API 凭据创建 Tunnel 和 DNS，并将运行凭据返回给客户端。[Worker 源码](https://github.com/tuanngocptn/nport/blob/main/server/src/index.ts) | 公共后端是入口可用性、子域名治理、流量治理与凭据保护的额外单点。MIT 许可证不等于公共服务有 SLA 或审计承诺。 |
| README 写明退出时清理 Tunnel/DNS，且约 4 小时自动清理；Worker 的默认最大健康隧道年龄也是 4 小时。[README Cleanup](https://github.com/tuanngocptn/nport#-cleanup) [Worker 源码](https://github.com/tuanngocptn/nport/blob/main/server/src/index.ts) | 与 Lay 常驻 Relay、稳定 URL、登录/配对和长期 WSS 相冲突。 |
| 当前为 `v2.1.6`（2026-08-03），提交记录至 2026-08-04。[package.json](https://github.com/tuanngocptn/nport/blob/main/package.json) [Release](https://github.com/tuanngocptn/nport/releases/tag/v2.1.6) [Commits](https://github.com/tuanngocptn/nport/commits/main) | 有近期维护迹象，但不足以推导生产 SLA、长期兼容性、事故响应或数据处理承诺。 |
| CLI 自动下载/启动 `cloudflared`。[NPort tunnel 源码](https://github.com/tuanngocptn/nport/blob/main/src/tunnel.ts) | 另有第三方 CLI 与自动二进制供应链；生产应直接管理官方 `cloudflared` 的固定版本与升级。 |

结论：NPort 仅可用于不含真实账号、配对码、token 或隐私数据的临时开发演示，不应用 `*.nport.link` 承载 Lay 登录、配对或长期 WebSocket。

## 自有 Cloudflare Tunnel 的前置条件与边界

1. **账户和域名：**需要 Cloudflare 账户、已接入 Cloudflare 的域名、能运行 `cloudflared` 的服务器；Cloudflare 将这些列为发布应用的前置条件。[Setup prerequisites](https://developers.cloudflare.com/tunnel/setup/#prerequisites)
2. **DNS 管理：**公开主机名需要 CNAME 到 `<UUID>.cfargotunnel.com`；只有同一 Cloudflare 账户的 DNS 记录可以代理该 Tunnel。[Routing DNS](https://developers.cloudflare.com/tunnel/routing/#dns-records)
3. **网络：**服务器要允许到 Cloudflare 7844 的 TCP/UDP 出站；官方建议 origin 阻断全部入站流量。[Firewall rules](https://developers.cloudflare.com/tunnel/configuration/#firewall-rules)
4. **凭据：**Tunnel/DNS 权限按最小权限配置；不把 tunnel token、API token、账户 ID 或 DNS 细节写入 Git、文档或命令历史。[Cloudflare Setup](https://developers.cloudflare.com/tunnel/setup/#create-a-tunnel)
5. **应用防护：**`ALLOWED_ORIGINS`、不同的 Lay machine/web token、连接与缓冲上限仍必须保留；Tunnel 只解决入口连通性和传输加密。[Lay 配置](../../README.md#L55-L72)

运营边界：Cloudflare 是外部控制面与数据路径，不是完全自托管；其发布更新可能断开 WebSocket，客户端必须心跳和重连。[Cloudflare WebSockets：technical note](https://developers.cloudflare.com/network/websockets/#technical-note) 不使用免账户的 Quick Tunnel：官方仅将其用于测试，限制 200 并发请求且不支持 SSE。[Quick tunnels](https://developers.cloudflare.com/tunnel/setup/#quick-tunnels-development)

## 方案比较

| 维度 | NPort 公共后端 | 自有 Cloudflare Tunnel | Caddy/Nginx + 公网 443 |
| --- | --- | --- | --- |
| 入站端口要求 | 无 | 无 | 需要 |
| HTTPS/WSS | Cloudflare 边缘 | Cloudflare 边缘 | 服务器终止 TLS |
| 域名/DNS/Tunnel 控制权 | NPort 运营者 | 本项目 Cloudflare 账户 | 本项目/域名提供商 |
| 稳定常驻 URL | 不适合，约 4 小时清理 | 适合 named Tunnel | 适合 |
| 适合 Lay 生产入口 | 否 | **是，首选** | 只在可直接开放 443 时可选 |

## 推荐落地与验证范围

在满足上述账户、域名和出站 7844 条件时，采用 **官方 Cloudflare Tunnel → `127.0.0.1:8080` Lay Relay**：Relay 仅监听 loopback，浏览器和 Mac Connector 改用自有域名的 `https://`/`wss://`，不开放任何 Lay 入站端口。上线前针对真实入口验证 `/healthz`、浏览器 `/v1/tunnels`、Connector 的 `/v1/control` 与 `/v1/data`、断网重连和空闲 WSS heartbeat。

若组织不能接受 Cloudflare，或服务器的出站 7844 被阻断，不应改用 NPort（底层依赖相同）；应改用可直接开放 443 的服务器部署 Caddy/Nginx，或提供可用出站网络。

## 一手来源

- [NPort README](https://github.com/tuanngocptn/nport#readme)
- [NPort Architecture](https://github.com/tuanngocptn/nport/blob/main/docs/ARCHITECTURE.md)
- [NPort CLI cloudflared source](https://github.com/tuanngocptn/nport/blob/main/src/binary.ts)
- [NPort Worker source](https://github.com/tuanngocptn/nport/blob/main/server/src/index.ts)
- [NPort v2.1.6 release](https://github.com/tuanngocptn/nport/releases/tag/v2.1.6)
- [Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/)
- [Cloudflare Tunnel setup](https://developers.cloudflare.com/tunnel/setup/)
- [Cloudflare Tunnel routing](https://developers.cloudflare.com/tunnel/routing/)
- [Cloudflare Tunnel configuration](https://developers.cloudflare.com/tunnel/configuration/)
- [Cloudflare WebSockets](https://developers.cloudflare.com/network/websockets/)
