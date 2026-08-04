# React Native 明文 WebSocket 的 E2E 加密可行性

## 结论

可做，但它只能保护 Relay 透明转发后的 Pi RPC 内容，不能把 `ws://` 变成 HTTPS/WSS，也不能保护登录、账户 token、Host 信息和流量特征。

当前移动端是 Expo/React Native，已经使用 `expo-crypto` 和 `expo-secure-store`。`expo-crypto` 可做 AES-GCM，却没有公开的 X25519 密钥协商 API；不能把浏览器 WebCrypto 的 X25519 当作 Android 能力。建议新增 `react-native-libsodium`，在 Android 原生层使用 libsodium 的 X25519 和 `crypto_box_easy`。这要求使用 Expo development build，不支持 Expo Go。

Connector 端直接使用项目已有的 `golang.org/x/crypto`：`nacl/box` 与 libsodium `crypto_box_easy` 完全对应。Relay 保持透明转发，无需参与解密。

## 已完成的独立互操作验证

临时 demo 位于 `/tmp/e2e-demo`，未修改业务代码。执行命令：

```sh
cd /tmp/e2e-demo
go build -o connector connector.go
node react-native-sodium-demo.mjs
```

实际输出：

```text
PASS: React Native libsodium-compatible crypto_box ↔ Go nacl/box
PASS: tampered ciphertext rejected by Poly1305 authentication
Frame sizes: publicKey=32, nonce=24, authTag=16
```

验证内容：

1. JS 端用 `libsodium-wrappers` 的 `crypto_box_keypair` 产生 32 字节 X25519 密钥；该 API 与 `react-native-libsodium` 的 Android API 对齐。
2. JS 端用 `crypto_box_easy` 加密请求，Go 端用 `nacl/box.Open` 成功解密。
3. Go 端用 `nacl/box.Seal` 加密响应，JS 端用 `crypto_box_open_easy` 成功解密。
4. 翻转响应密文的一个 bit 后，JS 解密失败；Poly1305 完成完整性校验。

这里的 JS 运行时只用于运行 libsodium 兼容性 demo，不是把 Node/Bun 当成 React Native 运行时。原生 Android 仍应在 development build 上补一条真机冒烟测试。

## 依赖与构建影响

移动端安装：

```sh
cd apps/mobile
npm install react-native-libsodium
```

在 Expo 配置中加入插件：

```js
plugins: [['react-native-libsodium', {}]]
```

随后重建 Android development build。仅 `expo start` 加 Expo Go 不会加载这个原生模块。现有 Android 最低版本是否满足库要求，需要在加依赖时按该库的当前 release 再核对；其公开 README 当前要求 Android `minSdkVersion` 至少为 24。

`expo-secure-store` 可保存手机端已验证的 Connector 签名公钥和配对记录；它不应用于保存每条 tunnel 的临时会话私钥。临时私钥只留在内存，并在隧道关闭时清零或丢弃。

## 建议协议：认证的临时 X25519 会话

不要只在 WS 上互换 ECDH 公钥。Relay 或链路攻击者能替换两侧公钥，形成中间人攻击。必须先让手机客户端有一个可信的 Connector 长期身份公钥。

### 配对阶段

1. Connector 首次启动生成 Ed25519 签名密钥对，私钥只留在 Mac 的受限本地存储。
2. Connector 在本地显示一次性 QR 码：Host ID、Ed25519 公钥指纹、过期时间和随机配对码。
3. 手机通过本地/物理可信渠道扫描 QR 码，把 Connector Ed25519 公钥存入 `SecureStore`；显示并确认 Host 名称与指纹。
4. 更换 Connector 身份密钥必须再次扫码确认，不能由 Relay 推送的公钥静默覆盖。

这一步让手机客户端能确认后续应答来自那台 Mac，而不是伪造的 Relay 或网络中间人。

### 每条 tunnel 的握手

Relay 完成原有 `tunnel.ready` 后，双方把后续业务帧切为加密帧：

```text
Mobile                                Relay                   Connector
  e2e.hello {clientEphemeralX25519, clientRandom}  ----------->
                                                                  生成临时 X25519 密钥
  <--- e2e.reply {connectorEphemeralX25519, connectorRandom,
                  Ed25519签名(transcript)}
  校验已固定的 Connector 签名公钥
  派生会话并开始 e2e.data
```

签名 transcript 使用确定的二进制编码，至少包含：协议版本、`machineId`、`tunnelId`、客户端临时公钥、Connector 临时公钥、双方随机数和双方角色。禁止直接拼接 JSON 再签名。

客户端验证签名后才可发送任何 Pi RPC。Connector 仅接受已完成握手且序号合法的加密业务帧。

### 数据帧

推荐先采用已验证的互操作加密方案：libsodium `crypto_box_easy` 与 Go `nacl/box`。

```json
{
  "type": "e2e.data",
  "version": 1,
  "n": "base64(24-byte nonce)",
  "c": "base64(ciphertext || 16-byte Poly1305 tag)"
}
```

明文是确定编码的：`{ "session": "...", "seq": 42, "payload": <原 Pi RPC JSON> }`。接收方要求当前 session 且 `seq` 严格递增，借此拒绝重放和乱序。每个方向各自维护序号；nonce 由 16 字节随机前缀与 8 字节序号构造，不能复用。临时 X25519 私钥在 tunnel 结束后丢弃，因此一次会话密钥泄漏不应解开历史 tunnel。

`crypto_box_easy` 是 XSalsa20-Poly1305，不是 AES-GCM。它在 React Native 和 Go 已有明确、可运行的互操作路径，先用它比拼接 AES-GCM、HKDF、nonce 管理代码更可靠。

## 现有 Lay 改动范围

Relay 的 `internal/relay/relay.go` 在 `tunnel.ready` 后按 WebSocket frame 原样互转数据；因此它不需要加密逻辑，也不应持有任何 E2E 私钥。

需要变更的只有两端：

- `apps/mobile/App.tsx`：在 `tunnel.ready` 后完成握手；业务 JSON 不再直接 `socket.send(JSON.stringify(...))`，而是由一个连接级加密会话编码和解码。`bridge.ready`、Pi 事件也只能在成功解密后交给现有 `handleMessage`。
- `internal/connector/connector.go`：在 data socket 与 `bridgeSession` 之间加入对应会话；先完成认证握手，再对双向业务 JSON 使用 `nacl/box`。
- 新增独立的 `internal/e2e` 与 `apps/mobile/src/e2e.ts`，放帧编解码、握手 transcript 和单元测试。不要把密码学逻辑塞进 UI 组件或 Relay。

原有 `tunnel.open`、`data.open`、`tunnel.ready`、`data.ready` 仍是明文协议控制帧。它们必须保持严格解析和超时限制；E2E 握手也应加短超时及每 socket 单次握手限制，避免被耗尽资源。

## 不能解决的风险

1. **登录密码和账户 session token 仍会经过明文 HTTP/WS。** 当前 `/v1/auth/login` 和 `tunnel.open.token` 不在 E2E 隧道内；被动监听者可窃取 token，主动攻击者可拒绝服务或抢占 tunnel。必须继续修复 HTTPS/WSS 或换用可信 TLS 隧道，E2E 不能替代传输层安全。
2. **Relay 仍可看到连接时间、包大小、Host ID、tunnel 数量和控制帧。**
3. **未经过 QR/指纹确认的临时 ECDH 没有身份认证。** 它只能防被动监听，防不了中间人。
4. **手机端 Web 目标不同。** `react-native-libsodium` 在 Web 使用 WebAssembly 兼容层，需要 `await ready`；当前需求是 React Native Android，先不要以 Web 构建作为安全验收。
5. **密钥轮换与设备丢失必须有撤销路径。** 删除配对或变更 Connector 签名公钥后，旧手机不得再打开 tunnel。

## 实施前的验收条件

- Android development build 上：扫码固定 Connector 公钥后，手机与 Mac 可完成签名握手并双向执行一个 Pi RPC。
- Relay 抓包只能看到握手、nonce 和密文，不能看到 Pi JSON、prompt 或输出。
- 篡改、重放、重复 nonce、错误签名、错误 Host 公钥均被拒绝并关闭 tunnel。
- 未完成 E2E 握手时，Connector 不启动 Pi 子进程且不处理业务帧。
- 手机删除配对记录后，必须重新扫码才能连接该 Connector。

## 资料

- Expo Crypto: https://docs.expo.dev/versions/latest/sdk/crypto/
- react-native-libsodium: https://github.com/serenity-kit/react-native-libsodium
- libsodium `crypto_box`: https://doc.libsodium.org/public-key_cryptography/authenticated_encryption
- Go `nacl/box`: https://pkg.go.dev/golang.org/x/crypto/nacl/box
