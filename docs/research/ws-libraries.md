# Research: uWebSockets 与 libwebsockets 是否适合 Lay

## Summary

**明确结论：两者都是可嵌入应用的底层网络库，不是安装后即可使用的 relay / 远程访问产品。** 它们均不提供 Lay 所需的账号体系、设备注册或配对、Web 管理 UI、Android 成品客户端和反向 tunnel；最多提供实现这些功能所需的 HTTP / WebSocket 传输原语。

对当前 `/Users/didi/github/lay` 而言，采用任一库都**不会减少总体开发量**。Lay 已用 Go 和 `gorilla/websocket` 实现 relay、connector、鉴权、配额、保活和 tunnel 状态机；换库不能替代这些业务逻辑，反而需要 C/C++ 重写或 CGO/FFI、交叉编译及内存生命周期处理。建议保持现状；只有经压测确认 WebSocket 传输层本身是瓶颈、且愿意重写服务端时，才评估 uWebSockets；只有产品明确转向嵌入式/纯 C 多协议客户端时，才评估 libwebsockets。

## Findings

1. **产品定位：二者都是库，不是可部署成品。** uWebSockets 自称面向高要求应用的 HTTP/WebSocket **server library**，公开接口围绕 `App` / `SSLApp`、路由和监听；libwebsockets 自称轻量级纯 C 库，供应用实现网络协议 client 和 server。官方仓库提供源码、API、示例和测试，而非具备用户与设备数据模型的独立服务产品。[[uWebSockets README](https://github.com/uNetworking/uWebSockets#readme)] [[uWebSockets API 文档](https://unetworking.github.io/uWebSockets.js/generated/index.html)] [[libwebsockets README](https://github.com/warmcat/libwebsockets#readme)] [[lws 文档首页](https://libwebsockets.org/lws-api-doc-main/html/index.html)]

2. **成品功能核对：目标功能均不自带。** 下表中的“无”指官方项目没有交付可直接使用的该项产品能力；WebSocket/HTTP API 当然可以被上层应用用来自行开发这些能力。

   | 能力 | uWebSockets | libwebsockets | 对 Lay 的含义 |
   |---|---|---|---|
   | 账号、登录、权限、持久化 | 无 | 无 | 仍需自行设计身份、凭据轮换、存储与授权 |
   | 设备注册 / 配对 | 无 | 无 | 仍需自行实现 machine ID、注册审批或配对协议 |
   | Web 管理 UI | 无 | 无 | 示例不是管理后台；Lay 的 Vite/TS Web 仍需保留 |
   | Android 成品客户端 | 无 | 无 | lws 是可嵌入的 C 客户端库而非 Android App；uWS 也不交付 App |
   | 反向 tunnel / relay | 无 | 无 | 仍需自行实现 control/data 通道、路由、状态机、限额和清理 |

   这一判断来自官方声明的项目范围与公开 API/示例目录，而非把“仓库搜索不到某词”当作功能证明。[[uWebSockets examples](https://github.com/uNetworking/uWebSockets/tree/master/examples)] [[lws minimal examples](https://github.com/warmcat/libwebsockets/tree/main/minimal-examples)] [[lws client API](https://libwebsockets.org/lws-api-doc-main/html/group__client.html)]

3. **uWebSockets：高性能 C++ 服务端传输层，但覆盖面与 Lay 不匹配。** 主库使用 **C++17**，依赖其 C 传输层 [µSockets](https://github.com/uNetworking/uSockets)，采用 **Apache-2.0** 许可证。官方 API提供 HTTP、WebSocket、TLS 版 `SSLApp`、压缩、发布/订阅以及背压相关配置；项目强调性能和低内存，但这些是传输层特性，不是 tunnel 产品功能。其官方定位和 `App` API明显偏服务端，不能一并替代 Lay 需要主动连出 relay 的 Connector；Connector 还要另选客户端栈。[[uWebSockets LICENSE](https://github.com/uNetworking/uWebSockets/blob/master/LICENSE)] [[uWebSockets README](https://github.com/uNetworking/uWebSockets#readme)] [[App API](https://unetworking.github.io/uWebSockets.js/generated/classes/App.html)] [[WebSocket behavior/API](https://unetworking.github.io/uWebSockets.js/generated/interfaces/WebSocketBehavior.html)]

4. **libwebsockets：能力更广的纯 C client/server 库，但配置面更大。** lws 使用 **C**，采用 **MIT** 许可证，官方明确支持 client 与 server，并列出 HTTP/1、HTTP/2、WebSocket、MQTT 等协议角色，以及 TLS、代理和多种事件循环集成。其 CMake 构建暴露大量按角色、TLS 后端、事件循环和平台裁剪的选项；这有利于嵌入式和定制小镜像，却增加选型、编译和运维矩阵。其“minimal examples”仍是开发样例，不是账号、配对、UI 或 tunnel 产品。[[lws LICENSE](https://github.com/warmcat/libwebsockets/blob/main/LICENSE)] [[lws README](https://github.com/warmcat/libwebsockets#readme)] [[构建说明](https://libwebsockets.org/lws-api-doc-main/html/md_READMEs_README_build.html)] [[CMake 选项](https://github.com/warmcat/libwebsockets/blob/main/CMakeLists.txt)] [[协议/功能状态](https://libwebsockets.org/git/libwebsockets/tree/READMEs/README.features.md)]

5. **资源不能只看宣传数字，应按应用整体实测。** uWebSockets 的架构目标明确偏吞吐、连接规模与低开销；lws 强调轻量、可裁剪，且其构建文档说明可禁用不需要的协议和扩展。可是二者官方材料没有给出与当前 Go Lay 在相同 tunnel 协议、TLS、消息大小、连接数和背压策略下的可直接比较结果，因此不能据此断言能节省多少 CPU/内存。实际资源还包括 TLS 库、事件循环、应用缓冲区和 UI/业务进程；若要决策，应以 Lay 的真实并发、帧尺寸和慢消费者场景做端到端基准。[[uWebSockets README](https://github.com/uNetworking/uWebSockets#readme)] [[lws 项目介绍](https://libwebsockets.org/lws-api-doc-main/html/md_README.html)] [[lws 构建与裁剪](https://libwebsockets.org/lws-api-doc-main/html/md_READMEs_README_build.html)]

6. **对现有 Lay 的开发量评估：替换是负收益。** `/Users/didi/github/lay/README.md` 显示当前系统是 Go 单二进制 Relay + Go 单二进制 Connector + Vite/TypeScript Web，已经具有 `/v1/control`、`/v1/data`、`/v1/tunnels`、双 token、Origin 校验、背压/全局缓冲上限、ping/pong、超时和断线清理；`/Users/didi/github/lay/go.mod` 当前仅以 `github.com/gorilla/websocket v1.5.3` 提供 WebSocket 层。uWS/lws 只能替换其中很薄的帧传输部分，不能替换上述 Lay 协议和安全逻辑。

   - **采用 uWebSockets：高复杂度 / 高重写量。** Relay 要从 Go 改为 C++17；Connector 仍需别的客户端方案；还要重新实现并回归并发状态、背压、认证、日志、配置、systemd 发布及 Linux/macOS 构建。
   - **采用 libwebsockets：高复杂度 / 高重写量。** 它可覆盖 relay 与 connector 的底层 client/server，但两端都要改为 C，或引入 CGO/FFI。后者会破坏当前 `CGO_ENABLED=0` 的 Linux 静态式交叉编译路径，并增加回调生命周期、线程/事件循环边界和 native 依赖管理。
   - **保留 Gorilla：最低复杂度。** 维持 Go 类型安全、现有测试和单二进制交付。若未来性能不足，先 profile，并优先优化队列、复制、配额或 Go WebSocket 实现，而非先重写产品。

7. **许可证没有明显商业使用障碍，但须履行通知义务。** uWebSockets 是 Apache-2.0，包含版权/许可证保留和专利条款；libwebsockets 是宽松 MIT，要求保留版权与许可文本。若静态链接或随产品分发，还应分别审计 µSockets、TLS、压缩及事件循环等实际启用依赖的许可证；不能只看顶层仓库。[[uWebSockets LICENSE](https://github.com/uNetworking/uWebSockets/blob/master/LICENSE)] [[µSockets LICENSE](https://github.com/uNetworking/uSockets/blob/master/LICENSE)] [[libwebsockets LICENSE](https://github.com/warmcat/libwebsockets/blob/main/LICENSE)]

## 决策

| 方案 | 能否直接部署 | 能否减少 Lay 产品功能开发 | 集成/重写复杂度 | 建议 |
|---|---:|---:|---:|---|
| uWebSockets | 否 | 否 | 高；C++17，且偏服务端 | 不采用；仅在服务端传输瓶颈有实测证据时做独立 PoC |
| libwebsockets | 否 | 否 | 高；C/CMake/native 依赖与事件循环 | 不采用；仅在转向纯 C/嵌入式、多协议终端时重评 |
| 现有 Go + Gorilla | Relay/Connector 已可部署 | 已实现核心需求 | 最低 | **继续使用** |

**最终结论：不要用这两个库替换 Lay 当前实现。** 它们能减少“从零编写 WebSocket 协议栈”的工作，却不能减少 Lay 真正尚需承担的产品工作；而当前项目已经通过成熟 Go 库解决了协议栈问题。若未来需求扩展到账号、配对、管理 UI 或 Android，应优先寻找完整远程访问 / tunnel 产品作“购买或集成”评估，而不是继续横向比较 WebSocket 库。

## Sources

- Kept: [uWebSockets GitHub](https://github.com/uNetworking/uWebSockets) — 官方定位、语言、依赖、许可证和示例入口。
- Kept: [uWebSockets generated API](https://unetworking.github.io/uWebSockets.js/generated/index.html) — 官方公开的 App、WebSocket 行为和传输能力接口；域名含 `.js`，但页面同时列出 C++ API 入口，本文只用其核对共同 API 概念。
- Kept: [µSockets GitHub](https://github.com/uNetworking/uSockets) — uWebSockets 的官方底层依赖及许可证。
- Kept: [libwebsockets GitHub](https://github.com/warmcat/libwebsockets) — 官方定位、语言、协议角色、源码与许可证。
- Kept: [libwebsockets 官方 API 文档](https://libwebsockets.org/lws-api-doc-main/html/index.html) — client/server API、构建和裁剪信息。
- Kept: `/Users/didi/github/lay/README.md`、`/Users/didi/github/lay/go.mod` — 判断对当前项目实际开发量影响的一手本地依据。
- Dropped: 第三方性能榜单、博客和“最佳 WebSocket 库”文章 — 环境不可比，且本任务要求优先采用官方一手来源。
- Dropped: GitHub issue 中零散的 Android/tunnel 说法 — issue 不构成官方支持承诺，也不足以证明成品能力。

## Gaps

- 未运行三者在相同业务负载下的基准，因此资源判断仅限架构和构建复杂度，**没有量化 CPU、RSS 或连接上限**。
- “无账号/配对/UI/tunnel”是依据官方项目定位、API和示例作出的产品范围判断；官方没有逐项发布“不支持清单”。若候选仓库未来新增独立产品，应按锁定 commit/tag 复核。
- 未完成 Android NDK 的真实构建验证。即使 lws 可作为 native 库交叉编译，也不等于提供可安装、带 UI 和设备配对的 Android 客户端。
- 采用前仍需锁定具体 release/tag，核对 release notes、CVE、依赖 SBOM 和长期维护策略；本报告判断不依赖某个性能宣传或未固定的版本数字。
