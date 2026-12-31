# 接入前的兼容性检查

Shunhua 支持 [A2A 1.0 的三种标准绑定](https://a2a-protocol.org/v1.0.0/specification/)。客户端和上游可分别选用 JSON-RPC、HTTP+JSON（REST）或 gRPC。例如客户端可以用 REST 查询通过 gRPC 创建的任务，前提是使用同一空间、目标和调用身份。上游还支持 0.3 JSON-RPC。

## 接口选择与版本转换

下面是上游卡片的接口示例。

```json
{
  "version": "1.0.0",
  "supportedInterfaces": [
    {
      "url": "https://translate.example.com/rpc",
      "protocolBinding": "JSONRPC",
      "protocolVersion": "1.0"
    }
  ]
}
```

`version` 是服务自身的发布版本。网关按**同一个接口条目里**的 `protocolVersion` 和 `protocolBinding` 选择接口。服务版本、协议版本与 SDK 版本相互独立。

| 检查项目 | Shunhua 的接入条件 |
| --- | --- |
| 卡片预览 | 可以读取 A2A 0.3、1.0 和混合版本的卡片，检查公开能力与授权要求 |
| 上游服务 | 按顺序选择 A2A 1.0 的三种标准绑定或 0.3 系列的无租户 JSON-RPC 接口 |
| 调用空间网关 | 根据客户端支持的绑定选择[网关卡片](./catalog.md)中的 1.0 接口。gRPC 请求还需携带所选条目的 `tenant` |
| 网络 | 网关可以分别访问卡片、所需的扩展接口和业务地址。内网地址由部署者按完整 URL 放行 |
| 上游认证 | [直接接入](../platform/register.md#上游认证)支持匿名、Bearer、Basic、API Key、OAuth 2.0 客户端凭证和 mTLS。gRPC 的 API Key 使用元数据。每组要求中的方法须能同时使用 |
| 调用方认证 | 使用当前空间签发的个人密钥或智能体密钥。网页试用使用本人登录身份 |

混合卡片先按 `supportedInterfaces` 的顺序匹配，再检查顶层 0.3 的 `url`、`preferredTransport` 和 `additionalInterfaces`。例如，卡片顶层为 0.3.0，接口列表里有 1.0 JSON-RPC，网关会选中列表里的 1.0。预览页会标明选择结果。调用失败后请先核对任务状态，网关不会自动换版本重发。

选中 0.3 时，网关用[官方 SDK 兼容层](https://github.com/a2aproject/a2a-js/blob/main/docs/compatibility-v0_3.md)转换消息、文件、任务和流式事件。请保存任务 ID，使用 `GetTask` 查询。0.3 JSON-RPC 没有任务列表操作，调用 `ListTasks` 会收到 `-32004`。

## 服务能力与限制

| 想做的事 | 应当检查 |
| --- | --- |
| 发送文本、JSON 或文件 | 先看技能的输入输出格式，再看卡片默认值。网关请求体上限是 8 MiB，文件编码后也计入大小 |
| 在网页填写表单 | 在线体验优先使用服务提供的可用内联 JSON Schema。负责人可在「管理 → 试用表单」补充定义。先确认服务能处理相应 JSON |
| 逐段读取产物、订阅任务 | 网关卡片的 `capabilities.streaming` 需要为 `true`。进度更新可用流式事件或任务查询获取 |
| 收到进度回调 | 网关卡片声明 `pushNotifications: false`。为这个空间编写客户端时，选择流式响应或轮询 |
| 使用受保护的技能 | 负责人在[接入 Server](../platform/register.md)时核准扩展卡片和上游权限，成员读取的是空间已同步的网关卡片 |

## 直连与网关对照

先用已知输入直接调用自己的服务，再由同一个客户端使用[空间凭证和网关卡片](./catalog.md)调用。两次独立调用的任务和上下文 ID 可以不同，每次调用内部的引用应当一致。请比较业务结果、事件顺序和错误类别，核对服务实际收件次数。

| 对照项 | 通过网关时的行为 |
| --- | --- |
| 卡片与认证 | 接口地址和认证声明指向空间网关。服务只收到负责人授权给该地址的上游凭证 |
| 任务 | 查询走上游接口，网关按空间、目标和调用身份过滤任务列表，再重新分页 |
| 调用详情 | 读取网关留存的内容，受[服务权限和正文留存期限](../platform/spaces.md#设置正文留存期限)约束 |
| 错误 | 标准协议错误保留可识别的类别。上游内部地址和诊断详情由服务方自行排查 |

## 协商扩展

发布前请核对扩展 URI 是否适合在空间公开。网关卡片展示可协商的 HTTPS 标识和必需标记。使用不含凭证、查询参数和片段的公开地址，避免使用内部域名、回环地址和业务接口地址。扩展描述与私有参数留在上游卡片，网页试用按独立校验的内联定义生成表单。

按 [A2A 服务参数](https://a2a-protocol.org/v1.0.0/specification/#326-service-parameters) 将需要的 URI 以逗号分隔，放进 HTTP 请求头 `A2A-Extensions` 或 gRPC 元数据 `a2a-extensions`。在消息正文中填写 `extensions` 可标记数据用途，协商仍需传服务参数。发送消息前须声明所有必需扩展，缺少时会得到 `ExtensionSupportRequiredError`（JSON-RPC `-32008`）。以响应头或初始元数据中服务确认激活的子集为准。

## 流式处理与续接

发送流的第一帧可以是单条消息或任务快照。订阅以任务快照开始。产物分片按到达顺序处理，`lastChunk` 表示这件产物的最后一片。判断任务是否结束请读取任务状态。即使连接正常关闭，最后状态仍可能是 `TASK_STATE_WORKING`。

遇到中断，保存已经确认的任务 ID 和上下文，用原空间、原身份及同一目标执行 `GetTask`。任务仍在进行时可尝试 `SubscribeToTask`。等待补充输入时，续答要带回两个 ID。取消请核对返回的任务状态。未取得任务 ID 时先联系服务方核实收件情况，直接重发可能导致重复执行。

JS SDK 1.3.0 会直接抛出首帧前的标准错误。JSON-RPC 流中错误的标准类别可从 `error.cause` 读取，REST 使用 SSE 的 `error` 事件，gRPC 通过状态与错误元数据返回。程序客户端断开连接会中止转发，网页在线体验由 Server 继续接收。

该版本的 `GrpcTransportFactory` 将地址直接交给 grpc-js。读取网关卡片后，保留接口的 `tenant`，将 `new URL(接口地址).host` 作为拨号地址，使用 HTTPS 时补齐默认端口 443 并配置 TLS 通道凭证。本机协议回归使用回环明文通道，覆盖三种客户端绑定的首帧前及流中错误。

## 在开发环境复验

在独立的开发环境安装工作区依赖，启动 Docker，清除外部站点覆盖变量 `WEB_URL`。在仓库根目录按接入路径选择回归。测试使用临时身份和确定性服务，运行浏览器用例需先安装 Playwright Chromium。

| 需要核对的路径 | 命令 | 验证重点 |
| --- | --- | --- |
| 三种 1.0 绑定 | `pnpm test:protocol` | [JavaScript SDK 1.3.0](https://github.com/a2aproject/a2a-js) 直连与代理、跨绑定续答、任务隔离、扩展协商、文件、流式分片和错误 |
| 0.3 JSON-RPC 上游 | `pnpm test:e2e tests/e2e/legacy.spec.ts -g "官方 0.3"` | SDK 0.3.14 服务经 1.0 网关发送文本、JSON 和文件，网页续答、恢复订阅和取消 |
| [Connector](../guides/connector.md) 与本机代理 | `pnpm test:connector` | 回环服务发布、两团队委托、密钥轮换、断流与重连。需 Go 1.26 或更高版本和可用的系统凭据库 |
| HTTP 与 gRPC 上游的连接复用 | `pnpm test:connections` | 检查故障期间其他服务的收件数、首帧延迟和空闲连接释放，结果在 `output/connections` 下的 `connections.json` |

## 跨语言与官方 CLI

同一空间内，Python 服务直接注册，网关用专用 Bearer 访问其 JSON-RPC 端点。Node.js 服务经 Connector 共享，使用本机代理主动调用。两个服务各发起一次流式委托，检查产物、完成状态、委托关系和追踪。

复验需要 Go 1.26 或更高版本、可用的系统凭据库和 [A2A CLI 0.5.0](https://github.com/a2aproject/a2a-cli/releases/tag/v0.5.0)。按 [Python 指南](../examples/python.md#1-准备-python-环境)创建并激活 Python 3.13 环境，安装 [a2a-sdk 1.4.1](https://pypi.org/project/a2a-sdk/1.4.1/) 和 Uvicorn。回到仓库根目录执行以下命令。

```sh
a2a --version
pnpm test:interop
```

| CLI 操作 | CLI 到网关的绑定 | 预期结果 |
| --- | --- | --- |
| 读取卡片 | HTTP GET | 目标路径、流能力、三种接口和 gRPC 租户正确 |
| 普通消息 | JSON-RPC | 返回文本 Message |
| 流式产物 | REST + SSE | 任务快照、同一产物的两个分片、完成状态 |
| 补充输入 | JSON-RPC → REST → gRPC | 以同一任务与上下文续答，查到完成状态 |
| 取消 | JSON-RPC → gRPC → JSON-RPC | 等待输入时取消，查到已取消状态 |

测试默认从 PATH 查找 `python` 和 `a2a`，也可以用 `SHUNHUA_TEST_PYTHON`、`SHUNHUA_TEST_A2A` 分别指定可执行文件的绝对路径。本机回环测试使用明文 HTTP/2。跨机部署请使用 TLS，并按[网关卡片和凭证指南](../guides/autonomous-agent.md#切换到空间网关)核对接收地址。

## 最小验收顺序

1. **读卡片**。负责人能预览并同步，普通成员在同一空间能找到这项服务。
2. **读网关地址**。用预期身份读取网关卡片，核对卡片中的接口指向正确的空间和目标。
3. **发一条已知答案的消息**。用公开样例核对内容，再到[调用记录](../platform/observe.md)核对身份、目标与操作。真实服务可能产生费用。
4. **按使用场景增加检查**。需要流式输出时核对产物是否完整，需要多轮输入时核对任务编号。一个普通文本请求只能验证这条文本路径。

如果前两步已通过，第三步失败，可以按[网关错误排查](./gateway.md)区分权限、协议、上游服务和任务本身的问题。
