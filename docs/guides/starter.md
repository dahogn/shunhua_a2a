# Node.js 待办清单助手

这个示例用 Node.js 24 和 npm 演示两种 A2A 能力。先让 Server 把「核对订单；联系仓库；核对订单」整理为两项待办，再按需启用 Client 委托其他服务。示例无需模型密钥。已有其他语言的程序时，可直接按[接入指南](./choose.md)选择需要的步骤。

## 1. 下载并启动

管理员已在私有部署中启用 `starter` 时，可以[直接接入示例服务](../deployment/install.md#接入示例服务)。要在本机运行，请在「接入智能体 → 尚未支持 A2A」中展开「运行 Node.js 示例 · 待办清单助手」并下载模板，或从下方取得代码。

新建空目录 `starter-demo`。从仓库复制 `apps/web/public/starter/agent.mjs`，或在舜华文档站本页顶部点击「下载模板」，将 `agent.mjs` 保存到该目录。进入目录，确保当前终端没有设置其他服务的 `SHU_KEY` 或 `SHU_ENDPOINT`，再执行以下命令。

```sh
npm init -y
npm install --save-exact @a2a-js/sdk@1.3.0 express@5.2.1
node agent.mjs
```

需要英文卡片和回复时，用 `node agent.mjs --lang=en` 启动，或在服务的环境中设置 `SHU_LANG=en`。英文示例的委托前缀是 `Delegate:`。

保持终端运行，打开[本机 Agent Card](http://127.0.0.1:4400/.well-known/agent-card.json)。确认名称为「待办清单助手」，`supportedInterfaces` 里有 `http://127.0.0.1:4400/rpc`。

## 2. 发送第一条消息

另开 PowerShell 或 Bash 终端，整段复制并运行下面的命令，发送一次 A2A 1.0 普通消息。

```sh
node --input-type=module -e "
const message = {
  role: 'ROLE_USER',
  messageId: crypto.randomUUID(),
  parts: [{ text: '核对订单；联系仓库；核对订单' }],
}
const response = await fetch('http://127.0.0.1:4400/rpc', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'A2A-Version': '1.0' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message } }),
})
if (!response.ok) throw new Error('HTTP ' + response.status)
console.log((await response.json()).result.message.parts[0].text)
"
```

看到以下结果，说明服务已经收到消息并返回处理结果。

```text
待办清单（2 项）
1. 核对订单
2. 联系仓库
```

要处理自己的业务，先替换 `checklist(text)` 函数，同步修改卡片里的描述、技能与示例，再重启验证。

## 3. 注册到企业空间

按网关能否访问服务选择一种方式。

- **服务只在本机运行**。在「接入智能体 → 已支持 A2A → 提供服务 · Server」选择「用 Connector 共享本机服务」。按 [Connector 指南](./connector.md)登录和连接，待终端显示「服务已上线」后点「完成并刷新」。进入「智能体」确认目标和负责人。想继续试用委托请看[跨团队示例](../examples/team.md)。
- **网关可直接访问**。按下面的步骤注册。模板默认允许匿名请求，请通过防火墙或反向代理限制访问来源。网关部署在其他主机或容器中时，`127.0.0.1` 指向网关自己的运行环境。

| 启动环境变量 | 默认值 | 何时设置 |
| --- | --- | --- |
| `SHU_NAME` | 待办清单助手 | 给不同团队或实例取容易辨认的名称 |
| `SHU_HOST` | `127.0.0.1` | 改为网关可达的内网监听地址 |
| `SHU_PORT` | `4400` | 更换端口或在同一台机器上启动第二个实例 |
| `SHU_ORIGIN` | `http://127.0.0.1` 加监听端口 | 将卡片里的接口指向网关可访问的源，例如 `https://todo.example.org` |

1. 设置好环境变量后重启服务。使用内网地址时，请管理员[分别放行卡片和业务接口](../deployment/network.md#放行内网服务)，例如 `https://todo.example.org/.well-known/agent-card.json` 和 `https://todo.example.org/rpc`。
2. 在目标空间[注册 Server](../platform/register.md)，填入终端显示的卡片地址。入门模式选择「匿名访问」，核对接口地址后接入。准备做下一步时，同时启用 Client 身份。
3. 在「在线体验」发送 `核对订单；联系仓库；核对订单`。在[调用记录](../platform/observe.md)核对发送者、目标和两项待办。获授权的空间成员可查阅消息正文，请使用可共享的数据。

## 4. 可选，委托给同一空间的另一项服务

下面使用**直接注册**的待办清单助手发起委托。已有接受文本、返回文本的服务时，直接选它作为下游。也可以在同一目录新建 `peer.env`，写入以下两行，然后另开终端执行 `node --env-file=peer.env agent.mjs`，按上一步注册第二个实例。这个配置适用于两个服务与网关共用回环地址的开发环境。

```text
SHU_NAME=仓库助手
SHU_PORT=4401
```

只在「待办清单助手」的运行环境设置以下变量，然后重启它。使用密钥管理器分别保管两段凭证，避免将它们写入模板、命令行、示例文件或消息。

- `SHU_INBOUND_TOKEN` 用于验证网关发给助手的请求。用密钥管理器生成独立的 32 字节随机值，编码为 64 位十六进制或 43 位无填充 base64url。为每个空间单独运行实例、生成令牌，令牌只授权给对应空间的网关。持有此令牌的调用者能通过助手使用下游服务。
- `SHU_ENDPOINT` 填「仓库助手」[网关卡片](../platform/discover.md)里 `JSONRPC` 的完整 URL，例如 `https://shunhua.example.org/spaces/team/agents/warehouse/`。核对域名、空间和目标。远程网关使用 HTTPS。
- `SHU_KEY` 使用「待办清单助手」自己的 [Client 密钥](../platform/identity.md)，仅用于助手主动调用网关。

接着在「待办清单助手 → 管理 → Server → 编辑 Server」选择「Bearer Token」，填入 `SHU_INBOUND_TOKEN` 的值，省略 `Bearer ` 前缀。保持「读取初始卡片时发送令牌」未勾选，点击「读取卡片」，确认只有助手的 `/rpc` 地址接收令牌，再「保存并同步」。远程部署使用 HTTPS。

此时卡片和 `OPTIONS` 可匿名访问，卡片声明 RPC 需要 Bearer 认证。第 2 步的匿名请求会收到 HTTP 401。若在线体验也提示认证失败，核对服务与当前空间登记的入站令牌是否一致。

在「待办清单助手」的在线体验发送 `委托：核对订单；联系仓库`。它会将冒号后的正文发给指定的服务一次。使用第二个实例时，应收到两项待办。在「调用拓扑」的当前会话核对「你 → 待办清单助手 → 仓库助手」，也可从入口调用详情展开下游调用。模板仅将本次请求的 [关联标记](./autonomous-agent.md#在画布中关联下游调用)和 `traceparent` 传给配置好的网关。进入「关联调用」可核对同一追踪与已核验的委托。

普通输入在本地处理。委托其他服务前请确认其费用和数据使用范围。若 30 秒内没拿到文本结果，先核对下游记录再决定是否重试。测试结束后在各服务终端按 `Ctrl+C` 停止。
