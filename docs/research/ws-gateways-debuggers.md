# Research: go-ws-gateway-proxy 与 ws-server-ftw 能否替代 Lay

## Summary

**结论：目前不能认定这两个项目存在且可用，更不能认定它们能够替代 Lay。** 本次运行环境没有 Web 搜索、HTTP 或 GitHub API 能力，因而无法从候选仓库取得 README、许可证、提交记录、release 或源码；`JWT/OIDC`、多上游、`MQTT/raw WebSocket`、token 撤销、管理 UI 等说法全部属于**未证实声明**，不应进入选型结论。

Lay 的本地一手 README 明确要求 Connector 只出站且不监听端口，由 control connection 接收 tunnel 请求，再为每条 tunnel 主动建立 data connection；ready 后双向保持 text/binary 类型和帧顺序。普通 WebSocket 反向代理、调试器或消息 broker 即使支持 JWT，也不能自然满足该模型。因此，在取得并审计两个候选仓库前，结论应为 **不替代 / 不采用**。

## Findings

1. **[阻断] 两个候选仓库的存在性均未得到一手证据确认。** 待核实的规范 URL 分别是 [`mortdiggiddy/go-ws-gateway-proxy`](https://github.com/mortdiggiddy/go-ws-gateway-proxy) 和 [`abidibo/ws-server-ftw`](https://github.com/abidibo/ws-server-ftw)。本次无法打开 URL 或调用 GitHub API，因此不能区分“真实公开仓库”“已删除/改名”“私有仓库”或“清单中名称失真”。仅有 owner/repo 字符串不是存在性证据；报告也不将项目断言为“不存在”。

2. **[阻断] 活跃度与许可证未知，不能进入依赖评估。** 两个候选均未取得默认分支、最近提交日期、维护者活动、issue/release、归档状态，也未取得根目录 `LICENSE` 或源码文件许可证头。尤其不能根据 README 徽章、仓库简介或 Go 生态惯例推断 MIT/Apache-2.0。许可证缺失或不明会直接阻断复制、修改和分发；活跃度则至少应以默认分支提交、release 和 issue 响应交叉核对。[GitHub REST：Repositories](https://docs.github.com/en/rest/repos/repos) / [Licenses](https://docs.github.com/en/rest/licenses)

3. **[阻断] 未取得 README/源码，所有功能宣称均为未证实。** 下表中的“未证实”不是“不支持”，而是当前没有一手材料可以证明支持；选型时应按“不满足”处理，直到源码或可复现实验给出正面证据。

   | 能力 | go-ws-gateway-proxy | ws-server-ftw | 需要的一手证据 |
   |---|---|---|---|
   | JWT | 未证实 | 未证实 | 验签代码、算法/issuer/audience 校验、测试与配置文档 |
   | OIDC | 未证实 | 未证实 | discovery/JWKS 获取与轮换、issuer/audience 校验代码；“接受 JWT”不等于支持 OIDC |
   | 多上游 | 未证实 | 未证实 | route/upstream 数据结构、选择规则、隔离与并发测试 |
   | MQTT | 未证实 | 未证实 | MQTT CONNECT/SUBSCRIBE/PUBLISH 或 broker bridge 源码；WebSocket transport 本身不等于 MQTT |
   | raw WebSocket | 未证实 | 未证实 | 标准 WS 握手和双向 text/binary frame 的集成测试；TCP raw 与 raw WS 也不是同一概念 |
   | token 撤销 | 未证实 | 未证实 | denylist/introspection/session version/短期 token 策略、持久化和跨实例一致性；JWT 过期不等于主动撤销 |
   | 管理 UI | 未证实 | 未证实 | UI 源码、构建产物、访问控制和管理 API；Swagger/调试页不等于管理 UI |

4. **[高] 即使上述通用功能存在，也不足以替代 Lay 的反向连接协议。** Lay 的基线不是“把一个 WebSocket 转发到固定 upstream”，而是：`Browser -- /v1/tunnels --> Relay <-- /v1/control + /v1/data -- Connector`；Connector 不监听端口，只向 Relay 发起连接；浏览器按 machine ID/凭据选中设备；Relay 经 control 下发 tunnel 请求，Connector 再主动创建 per-tunnel data socket；ready 后透明转发 text/binary 并维持帧序。候选必须逐项证明这些语义，JWT、OIDC 或多 upstream 只能覆盖外围鉴权/路由，不能证明反向 rendezvous 与 tunnel 生命周期成立。[Lay README（本地一手文件）](../../README.md)

5. **[高] 当前没有证据证明任一候选具备“按用户/设备配对”。** Lay 当前本地实现以 `MACHINES_JSON` 将 machine ID 映射至独立 `machineToken`/`webToken`，Connector 用 Bearer machine token，浏览器首条 `tunnel.open` 携带 web token；这是设备定向和双侧凭据绑定的最低基线。候选即便有用户 JWT，如果 token 未绑定目标设备、路由权限和 tunnel，也不能防止跨设备访问。[Lay README：协议与配置](../../README.md#协议与安全)

6. **[高] 当前没有证据证明任一候选能做透明双向 text/binary tunnel。** 必须验证：双向流动、text/binary opcode 保留、消息/帧顺序、binary 非 UTF-8 安全、并发写串行化、背压/有界队列、半开与任一侧断开清理、payload 限制、ping/pong。只展示 echo、JSON 消息、MQTT over WS 或单向 pub/sub 均不足以证明透明 tunnel。Lay README 明确声明 ready 后保持 text/binary 类型及帧顺序，并描述有界队列和清理策略。[Lay README：协议与安全](../../README.md#协议与安全)

7. **[中] Lay 自身也没有 OIDC、通用 JWT、动态撤销或管理 UI，不能把候选的未知能力当成已经解决这些差距。** 当前 README 描述的是静态 `MACHINES_JSON`、machine/web token 与单进程内存状态；若产品需求已经升级到多用户 OIDC、即时撤销或运营后台，应单独设计身份/授权控制面，而不是用“可能支持 JWT 的 WS 网关”替换数据面后默认获得这些能力。[Lay README：配置](../../README.md#配置)

## 替代性判定

| 必要条件 | go-ws-gateway-proxy | ws-server-ftw | 判定 |
|---|---|---|---|
| 可确认的公开源码与许可证 | 未核实 | 未核实 | 阻断 |
| Mac Connector 仅出站、不监听 | 未证实 | 未证实 | 阻断 |
| control rendezvous + per-tunnel data connection | 未证实 | 未证实 | 阻断 |
| 手机/Web 跨网访问 | 未证实 | 未证实 | 阻断 |
| 用户/设备授权配对 | 未证实 | 未证实 | 阻断 |
| 双向透明 text/binary 与顺序保持 | 未证实 | 未证实 | 阻断 |
| 资源上限、背压、超时和断连清理 | 未证实 | 未证实 | 阻断 |
| JWT/OIDC/撤销/管理 UI 等附加能力 | 全部未证实 | 全部未证实 | 不得采信 |

**最终判断：两者当前都不能作为 Lay 的可替代方案。** 这是一项“证据不足导致的不采用”决定，而不是源码审计后确认“不支持”的结论。

## 人工复核清单

若后续可联网，应对每个候选执行同一套复核，避免仓库同名、改名或清单内容拼接造成误判：

1. 用 GitHub仓库页面及 `GET /repos/{owner}/{repo}` 确认存在性、是否 archived/fork、创建/更新时间、默认分支；保存响应时间与 commit SHA。
2. 获取默认分支根目录、README、`LICENSE`/`COPYING`、`go.mod`、release/tag；许可证以文件内容和 GitHub license API 交叉核对。
3. 在固定 SHA 搜索 `jwt`、`oidc`、`jwks`、`issuer`、`audience`、`revoke`、`introspection`、`mqtt`、`upstream`、`websocket`、`binary`、`admin`，不能只读 README。
4. 建立最小实验：NAT 后 Connector 不开监听端口；两个设备、两个 Web 用户做允许/拒绝矩阵；并发 tunnel；随机 binary、text、空消息和大消息双向回环；断网重连、慢消费者和 token 撤销。
5. 若项目只提供传统 client→gateway→upstream 正向代理，替换它需要另写 Connector、control/data 协议、配对授权和生命周期管理；此时最多复用 WS transport/auth 中间件，不应称为“直接替代”。

## Sources

### Kept

- [Lay README（仓库内一手文件）](../../README.md) — 本次可直接读取，用于确定待替代系统的出站 Connector、control/data、配对、透明帧与资源治理基线。
- [mortdiggiddy/go-ws-gateway-proxy 候选 URL](https://github.com/mortdiggiddy/go-ws-gateway-proxy) — 仅作为待人工验证的项目标识；**本次未成功取回内容，不构成存在或能力证据**。
- [abidibo/ws-server-ftw 候选 URL](https://github.com/abidibo/ws-server-ftw) — 仅作为待人工验证的项目标识；**本次未成功取回内容，不构成存在或能力证据**。
- [GitHub REST API：Repositories](https://docs.github.com/en/rest/repos/repos) 与 [Licenses](https://docs.github.com/en/rest/licenses) — 后续核验仓库元数据和许可证的官方接口说明；本次未调用。

### Dropped

- 用户清单中的功能描述 — 没有 README、固定 commit 源码或实验结果支撑，不能作为事实。
- 搜索摘要、聚合站、博客和项目同名页面 — 本次未取得，且即使取得也不能替代仓库源码/许可证一手证据。

## Gaps

- 无法确认两个 GitHub URL 当前返回 200、404，还是因私有/改名而不可见。
- 无法提供最近提交、release、contributor、issue 响应等活跃度日期或数字。
- 无法确认许可证文本，也无法审计 README、Go module 与源码实现。
- 无法对候选运行互操作、NAT、二进制帧、背压、断连或鉴权测试。

在这些缺口关闭前，任何“支持 JWT/OIDC/MQTT/撤销/UI”或“可替代 Lay”的肯定说法都有较高误导风险。
