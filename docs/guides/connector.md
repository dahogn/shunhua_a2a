# 通过 Connector 接入

你在电脑上运行了一个 A2A Server，自己能访问 `127.0.0.1:4400`，同事和网关却访问不到。运行 **Connector** 后，电脑会主动连接舜华。获授权的同事在空间目录找到服务，网关通过这条反向连接把请求转给本机服务。你的电脑无需开放入站端口。

| 你的程序要做什么 | Connector 的作用 |
| --- | --- |
| 接收同事的调用 | `shunhua connect` 共享正在运行的本机 A2A Server。服务继续在你的电脑上执行 |
| 还要调用其他服务 | 可选的 [`--client` 本机代理](#让本机智能体主动调用同事的服务)为出站请求附加空间凭证。程序里的 A2A Client 负责构造请求、处理回复 |

已有网关可达的服务时可[直接提交卡片](../platform/register.md)。只有普通 HTTP 接口或业务函数时，先[适配 A2A](./adapt.md)。两种接入方式都使用同一个空间目录、权限和[调用拓扑](../platform/observe.md)。

在「接入智能体 → 已支持 A2A → 提供服务 · Server」中选择「用 Connector 共享本机服务」可查看命令。第一次使用请先[检查服务接口](#准备本地服务)。

## 安装与核验

在终端设置 `SHUNHUA_LANG=zh-CN` 或 `SHUNHUA_LANG=en` 可指定 Connector 和打包工具的提示语言。未指定时依次采用 `LC_ALL`、`LC_MESSAGES`、`LANG` 中首个非空值。服务卡片和消息使用服务自身的语言。

在接入窗口核对系统和处理器，点击「下载 Connector」获取 ZIP。浏览器可能无法区分处理器，请按运行服务的电脑手动调整，例如 M 系列 Mac 选择 macOS · Apple Silicon。点击「SHA256SUMS」下载对应清单，可复制旁边的 SHA-256 与管理员通过可信渠道提供的值比对。使用私有 CA 时向管理员索取根证书。

1. 在空目录中放入 ZIP 和已核实的校验清单。PowerShell 运行 `Get-FileHash -Algorithm SHA256 .\shunhua-*.zip`，逐位对照清单中对应文件的值。Linux 运行 `sha256sum -c SHA256SUMS`，macOS 运行 `shasum -a 256 -c SHA256SUMS`。校验失败时停止安装。
2. 解压到独立版本目录，将该目录加入当前用户的 PATH。执行 `shunhua --version`，核对版本、系统和架构。运行时需要已解锁的系统凭据库，Windows 使用凭据管理器，macOS 使用钥匙串，Linux 使用 Secret Service。
3. 升级时先核验新包。等待在途任务结束，按 Ctrl+C 断开共享，保留原目录和设备密钥。切换 PATH 后核对版本，使用相同的配置重新连接并核对智能体编号。需要回退时切回与部署兼容的旧包，按原身份查询在途任务。

## 准备本地服务

用自己的服务或启动一个示例，例如 [Python 题录查询](../examples/python.md)（端口 9999）或 [Node.js 待办清单](./starter.md)（端口 4400）。保持服务运行，检查下列条件。

- 卡片位于 `/.well-known/agent-card.json`。检查描述、示例和扩展，移除密钥及私密数据。确认可将服务信息上传到私有部署。
- 卡片的首个接口须为 A2A 1.0 JSON-RPC。卡片和该接口使用相同的 HTTP 或 HTTPS 协议、回环 IP 和显式端口。`localhost` 固定指向 `127.0.0.1`。IPv6 使用 `[::1]`。
- 只开放提供 A2A 的路径。业务路径使用普通字符，不带查询参数、转义、重定向或片段。将匿名服务限定在受信任的单用户环境，本机其他进程也能访问它。

## 登录并发布

连接成功后，空间成员默认可以调用本机服务并查看通信正文。敏感服务应先在受控空间发布，再按需[限制访问](../platform/spaces.md#设置服务访问权限)和邀请成员。

使用已加入目标空间的账号登录。管理多套环境时，为每套环境的命令设置独立的 `SHUNHUA_PROFILE`，名称使用字母、数字、连字符或下划线，忽略大小写。

Connector 默认使用系统信任库。[部署使用私有 CA](../deployment/network.md) 时，从受信渠道核验 PEM 根证书，为每条命令设置 `SHUNHUA_CA_FILE` 为该文件的绝对路径。此时 Connector 只信任文件中的证书，仍校验主机名。更新证书后重启 Connector。

在服务所在电脑另开一个终端，依次复制接入窗口中的两条命令。窗口的登录命令通过 `--server` 指定当前站点。也可按以下示例手动输入站点。把 4400 换成你的服务端口，使用服务根地址。

```sh
shunhua login
shunhua connect http://127.0.0.1:4400
```

1. 输入私有部署的 HTTPS 根地址、邮箱和密码，按编号选择空间。开发机上的部署也可使用回环 HTTP 地址。
2. 核对部署、空间、服务名和版本。只在同意网关读取所列卡片、检查并调用所列接口时输入 `y`。
3. 等待「服务已上线」和智能体编号。网关会经连接再次读取卡片并用 OPTIONS 检查端点。检查期间保持本机服务运行。
4. 保持连接，在接入窗口点击「完成并刷新」。请同事在同一空间从「智能体」打开「在线体验」，按卡片示例发送消息。待办清单助手收到「核对订单；联系仓库；核对订单」时应返回两项待办。到「调用记录」核对发送人的身份和目标。程序使用[空间网关卡片](../reference/catalog.md)。

想同时验证直接接入和同事复核，可以按[两个团队共享服务](../examples/team.md)运行另一个模板实例。

## 共享需要认证的本机服务

用密钥管理器把凭证注入 Connector 进程的环境变量。在仅本人可修改的 UTF-8 文件 `local.json` 中填写确切业务地址和变量名。请只使用自己核实过的配置文件。以下示例让 Connector 用同一个 API Key 读取受保护的卡片、调用本机服务。

```json
{
  "rpcUrl": "http://127.0.0.1:4400/rpc",
  "card": true,
  "apiKey": { "header": "X-API-Key", "valueEnv": "LOCAL_AGENT_KEY" }
}
```

运行 `shunhua connect --auth local.json http://127.0.0.1:4400`。根地址中的协议、主机名和端口须与 `rpcUrl` 完全相同，路径须与卡片首个接口一致。公开卡片省略 `card`，只在业务请求中附加认证头。OPTIONS 仅检查连通性。上线后用一次获授权的实际请求核对业务权限。

根据本机服务要求选用以下字段。Bearer、Basic 和 OAuth 2.0 共用 Authorization 头，三选一，均可组合一个独立的 API Key 请求头和 mTLS。

| 方式 | 加入配置的字段 |
| --- | --- |
| HTTP Bearer | `"bearerEnv": "LOCAL_AGENT_TOKEN"` |
| HTTP Basic | `"basic": { "username": "operator", "passwordEnv": "LOCAL_AGENT_PASSWORD" }` |
| OAuth 2.0 客户端凭证 | `"oauth2": { "tokenUrl": "https://id.example.com/token", "clientId": "workstation", "secretEnv": "LOCAL_CLIENT_SECRET", "scopes": ["agent.call"] }` |
| 双向 TLS | 使用 HTTPS 回环地址，添加 `"certFile": "client.pem", "keyFile": "client-key.pem"`。卡片、业务和探测连接均使用该证书 |

OAuth 2.0 使用手工核准的 HTTPS 地址和 `client_secret_basic` 获取 Bearer 令牌，按有效期在内存中复用。使用私有 CA 时，本机服务的 `caFile` 写在配置顶层，令牌端点的 `caFile` 写在 `oauth2` 内。证书与私钥使用 PEM 文件，相对路径按命令运行目录解析。轮换本机凭证或证书后按 Ctrl+C，重新执行连接命令。

Connector 在本机核对卡片与各技能的认证要求。使用 `--auth` 时，上传的卡片会移除本地认证声明、签名和扩展卡片能力。所有获授权的空间调用共用这套本机身份，请为它配置最小权限，并检查响应内容适合共享。

## 让本机智能体主动调用同事的服务

需要以智能体身份调用下游时，给 Connector 开启本机代理。调用程序向代理提供**本机凭证**，Connector 为发往当前部署的请求加上这个智能体的**空间 Client 密钥**。

例如，保持上面的待办清单助手在线。另开终端启动[题录查询服务](../examples/python.md)，再用 [Python 客户端](../examples/python.md#4-实现-client)以题录服务的身份调用清单助手。两个服务共用同一个舜华空间，各有自己的智能体编号。

1. 用密钥管理器生成一次性的本机凭证，格式为 `shp_` 加 32 个随机字节的无填充 base64url 编码，后半段共 43 个字符。只向本次 Connector 和调用程序注入环境变量 `SHUNHUA_PROXY_TOKEN`。
2. 在登录时使用的配置下执行以下命令，核对两项授权后确认。新身份会同时启用 Client。已有身份请先在「智能体 → 管理」中启用 Client。如果已单独共享题录服务，先按 Ctrl+C 结束那条连接。

```sh
shunhua connect --client 7441 http://127.0.0.1:9999
```

3. 用终端显示的本机目录地址查询目标。也可以复制待办清单助手的「空间网关卡片地址」，只把站点部分替换为 `http://127.0.0.1:7441`，保留完整路径。
4. 在已激活 Python 环境的调用程序终端执行下面的 Bash 命令。它只为本次 Python 进程设置 `SHU_KEY`。按提示填入**本机代理的卡片地址**，再输入 `核对订单；联系仓库；核对订单`。

```bash
SHU_KEY="$SHUNHUA_PROXY_TOKEN" python client.py --gateway
```

5. 核对清单中的两项待办。在「调用记录」中确认发起方是题录查询服务，目标是待办清单助手。演示完毕按 Ctrl+C 结束连接，在两个 Bash 终端分别执行 `unset SHUNHUA_PROXY_TOKEN`。

自己的程序只向已核对的本机代理地址发送本机凭证，拒绝重定向。目录、卡片和 A2A 1.0 JSON-RPC 调用都要带 `Authorization: Bearer {SHUNHUA_PROXY_TOKEN}`。发起委托时，仅传递本次请求的[追踪与委托上下文](../reference/gateway.md#跨服务追踪)。

仅在从未签发过密钥时自动创建首把 Client 密钥，有效期 90 天。重置后下次请求使用新密钥。授权失效、过期或接管后请由负责人[核对凭证](../platform/identity.md)。停用 Client 会暂停主动调用，入站服务仍可接收请求。停用智能体会同时停止两个方向的新调用。

代理最多同时转发 16 个常规请求，另为目录、卡片、查询和取消预留两个位置。单次业务调用上限 10 分钟，网关或客户端可设置更短时限。超过并发限制会收到 429。需要长任务时，保存任务 ID 并按原身份查询。

## 离线与恢复

在「智能体 → 管理」核对 Connector 状态。连接状态表示隧道是否在线，业务接口的检查结果见「运行状态」。按 Ctrl+C 停止共享，已发布的条目会显示离线。

网络中断或网关重启后，保持 Connector 运行。它会重新核对会话、空间权限、设备绑定和卡片。已经发出的请求可能仍在执行，先用原身份查询任务或核对本机记录，避免重复提交。授权失效时重新登录，卡片或地址变更时重新运行连接命令并确认。

同一设备、部署、账号、空间、服务名和卡片地址可以复用身份。切换空间用 `shunhua space`，在目标空间重新确认。用 `shunhua logout` 注销登录。只有打算放弃本机绑定时才加 `--forget-device`。一个配置下的多个绑定共用该设备密钥。

入口需要支持 WebSocket 升级、长连接和 SSE 流式传输。连接和业务调用应到达同一个 Server。

## 为团队打包 Connector

Docker 构建控制台时自动生成六个安装包及校验清单。管理员可从站点的 `/downloads/connector/index.json` 核对版本和各包摘要。需要单独分发时，可按下列步骤指定版本和目标平台。

在选定版本的仓库根目录用 Go 1.26 或更高版本构建。保留 `go env GOROOT` 下的标准库源码、许可证和专利声明。打包时会核对目标程序的 Go 版本与工具链版本，再收录第三方声明。

将 `pilot1` 换成本次构建的唯一版本号，记录对应的源码版本。支持 Windows、Linux、macOS 的 amd64 和 arm64，目标如 `windows/amd64`、`linux/amd64`、`darwin/arm64`。

```sh
go -C connector run ./pack -version pilot1 -target windows/amd64
```

从 `output/connector-dist/shunhua-pilot1-windows-amd64` 取出 ZIP 和 `SHA256SUMS`。通过团队受信渠道单独提供校验值，保留 ZIP 内的第三方声明。每个目标系统单独打包和核验。
