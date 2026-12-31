# 通过网关发送消息和管理任务

在「智能体 → 详情 → 接入信息」复制**目标服务的空间网关卡片地址**，在「开发者设置」取得**调用方的空间密钥**。第一次调用可直接运行 [Python 客户端](../examples/python.md#4-实现-client)，或在「在线体验 → 代码调用」复制对应技能的示例。

```mermaid
sequenceDiagram
    participant C as 调用程序
    participant G as 舜华网关
    participant S as 目标服务
    opt 还没有卡片地址
        C->>G: 用空间密钥搜索目录
        G-->>C: 返回可见服务、调用权限和卡片地址
    end
    C->>G: 用同一密钥读取网关卡片
    G-->>C: 返回接口地址、协议和能力
    C->>G: SendMessage
    G->>G: 校验身份与调用权限
    G->>S: 按服务配置匿名访问或使用上游凭证
    S-->>G: 消息或任务
    G-->>C: 返回结果
```

从[网关卡片](./catalog.md)的 `supportedInterfaces` 选择一个 [A2A 1.0 绑定](https://a2a-protocol.org/v1.0.0/specification/)。下面六种操作都要带空间密钥和协议版本。三种绑定共享空间授权、任务归属和调用记录。

| JSON-RPC 方法 | HTTP+JSON 路径（相对于接口 URL） | gRPC 方法 |
| --- | --- | --- |
| `SendMessage` | `POST /message:send` | `SendMessage` |
| `SendStreamingMessage` | `POST /message:stream` | `SendStreamingMessage` |
| `GetTask` | `GET /tasks/{id}` | `GetTask` |
| `ListTasks` | `GET /tasks` | `ListTasks` |
| `CancelTask` | `POST /tasks/{id}:cancel` | `CancelTask` |
| `SubscribeToTask` | `POST /tasks/{id}:subscribe` | `SubscribeToTask` |

## HTTP+JSON（REST）

将卡片中 `HTTP+JSON` 的 URL 存入 `SHU_REST`。发送消息时直接提交[普通消息](#普通消息)里的 `params` 对象，任务 ID 放在路径中，列表筛选条件使用查询参数。

下例在 Bash 中用 [cURL 读取目录时的凭证](./catalog.md#搜索服务)查询当前身份在这个服务的前十个任务。目标需要支持 `ListTasks`。

```bash
printf '%s\n' "Authorization: Bearer $SHU_KEY" | \
  curl -q --fail-with-body --no-location --globoff -H @- \
    -H "A2A-Version: 1.0" "$SHU_REST/tasks?pageSize=10"
```

成功响应直接返回结果对象，流式响应的每条 SSE 事件包含一个 `StreamResponse`。检查 HTTP 状态码和错误对象里的 `error.details`。流开始后遇到错误时读取 `event: error`。

## gRPC

从 `GRPC` 条目的 URL 取主机和端口，使用 [A2AService 的官方 Protobuf 定义](https://github.com/a2aproject/A2A/blob/v1.0.0/specification/a2a.proto)。每个请求都要把卡片中的 `tenant` 原样填入同名字段，并在 metadata 里发送 `authorization: Bearer <空间密钥>` 和 `a2a-version: 1.0`。流式方法按顺序读取服务端返回的 `StreamResponse`。发生错误时可从 `grpc-status-details-bin` 解码 `google.rpc.Status`，查看 A2A 错误原因。

本机 Compose 默认通过 `127.0.0.1:50052` 提供明文 HTTP/2，开发 API 默认使用 50051。跨机部署请配置 [gRPC 入口和 TLS](../deployment/network.md)，再核对 `GRPC_PUBLIC_URL` 与卡片中的地址。

## JSON-RPC

用 HTTP POST 访问 `JSONRPC` 条目的地址。下文展示[普通消息](#普通消息)、[补充输入](#补充输入)、[流式响应](#流式响应)和[任务操作](#查询订阅和取消)的报文。

### 普通消息

以下请求沿用[目录 API](./catalog.md)中的文本翻译服务示例。实际调用时，替换为卡片给出的地址，使用发起方的空间密钥。

```http
POST /spaces/team/agents/translator/ HTTP/1.1
Host: shunhua.example.com
Authorization: Bearer {SHU_KEY}
A2A-Version: 1.0
Content-Type: application/json
Accept: application/json
```

请求体是一份 JSON 对象。网关的请求体上限为 **8 MiB**，包括内联文件编码后的内容和协议字段。

```json
{
  "jsonrpc": "2.0",
  "id": "rpc-1",
  "method": "SendMessage",
  "params": {
    "message": {
      "messageId": "msg-1",
      "role": "ROLE_USER",
      "parts": [{ "text": "请将 The service is available. 翻译成中文。" }]
    }
  }
}
```

服务直接回复消息时，响应结构如下。

```json
{
  "jsonrpc": "2.0",
  "id": "rpc-1",
  "result": {
    "message": {
      "messageId": "msg-2",
      "contextId": "ctx-3",
      "role": "ROLE_AGENT",
      "parts": [{ "text": "服务可用。" }]
    }
  }
}
```

最外层的 `id` 用于配对一次请求和响应，取字符串或数字。每条新消息都分配自己的 `messageId`。普通发送成功时，读取 `result.message` 或 `result.task`。收到任务时先看 `status.state`，再决定是否要继续操作。

### 补充输入

如果翻译请求缺少目标语言，服务可能返回 `result.task` 并将状态设为 `TASK_STATE_INPUT_REQUIRED`。假设任务编号是 `task-7`，上下文编号是 `ctx-3`，客户端在相同空间里用原调用身份向原目标发出一条新消息。

```json
{
  "jsonrpc": "2.0",
  "id": "rpc-2",
  "method": "SendMessage",
  "params": {
    "message": {
      "messageId": "msg-3",
      "taskId": "task-7",
      "contextId": "ctx-3",
      "role": "ROLE_USER",
      "parts": [{ "text": "翻译成简体中文。" }]
    }
  }
}
```

这里的 `message.taskId` 取自上次响应的 `result.task.id`。已完成、已失败、已取消或已拒绝的任务已经结束。要继续讨论同一主题，可以沿用 `contextId` 另发新消息，省略旧任务的 `taskId`。

### 流式响应

当网关卡片声明 `capabilities.streaming: true` 时，可以将第一次请求的 `method` 换成 `SendStreamingMessage`，设置 `Accept: text/event-stream`。这是发起新消息的另一种方式。已经发出普通请求并拿到任务编号时，想继续接收事件可以用 `SubscribeToTask`，避免把同一要求再发一遍。

接收端按 SSE 事件读取 `data`，每条事件里的 JSON-RPC 响应都要检查 `error`。建议使用官方 SDK 处理事件边界。下面是两条连续事件的示意，省略了更早的任务事件。

```text
data: {"jsonrpc":"2.0","id":"rpc-3","result":{"artifactUpdate":{"taskId":"task-8","contextId":"ctx-4","artifact":{"artifactId":"translation","parts":[{"text":"服务可用。"}]},"lastChunk":true}}}

data: {"jsonrpc":"2.0","id":"rpc-3","result":{"statusUpdate":{"taskId":"task-8","contextId":"ctx-4","status":{"state":"TASK_STATE_COMPLETED"}}}}

```

- `result.message` 是直接答复，`result.task` 是任务快照。
- `artifactUpdate` 携带产物。按 `artifactId` 区分产物，按 `append` 决定追加还是替换。`lastChunk` 表示这一份产物的最后一块。
- `statusUpdate` 携带任务进展。判断任务是否完成要看任务状态。流中断且没有收到最终状态时，先用任务编号查询进度。

### 查询、订阅和取消

这些操作仍然 POST 到同一个目标地址。下面是查询原任务的完整请求体。

```json
{
  "jsonrpc": "2.0",
  "id": "rpc-4",
  "method": "GetTask",
  "params": { "id": "task-7" }
}
```

| 方法 | `params` 示例 | 读取结果 |
| --- | --- | --- |
| `GetTask` | `{"id":"task-7"}` | `result` 就是任务，查看 `result.status.state` |
| `SubscribeToTask` | `{"id":"task-7"}` | 接收该任务接下来的 SSE 事件，需要流式能力 |
| `CancelTask` | `{"id":"task-7"}` | 请求服务取消任务，核对返回的状态或错误。关闭接收窗口只会断开连接 |
| `ListTasks` | `{"pageSize":10}` | 1.0 上游返回 `result.tasks` 和 `result.nextPageToken`。0.3 上游返回 `-32004`，请保存任务 ID 并使用 `GetTask` |

任务和上下文按**空间、调用身份、目标智能体**隔离。列表先过滤归属再分页，`pageSize` 默认为 50，范围为 1 到 100。下一页把非空的 `nextPageToken` 原样传入 `params.pageToken`，保持其他查询条件一致。返回空令牌时结束。

## 跨服务追踪

可在 HTTP 请求头或 gRPC metadata 中传入一条 [W3C `traceparent`](https://www.w3.org/TR/trace-context/)。服务发起下一跳时，沿用收到的上下文，或由自己的追踪库创建子 Span。网关沿用有效 Trace ID，每次调用生成独立 Span ID。缺失或无效的上下文会开启新的追踪。

Trace ID 仅供查找相关调用。查询任务仍需原调用身份，委托关系需经网关独立核验。只在 `traceparent` 中传递随机标识，避免把用户、会话或业务信息编码进追踪字段。

## 关联委托与限制调用

服务处理网关转发的消息时，可从 HTTP 请求头或 gRPC metadata 读取 `x-shunhua-invocation-link`。若处理期间需要委托同空间的另一项服务，用自己的 Agent 调用密钥发起请求，并将这次收到的值原样写入 `x-shunhua-parent-link`。标记只限本次处理，按请求保存，避免写入消息、日志或共享变量。

网关核对接收者、空间和父调用，再沿当前分支检查循环与层数。例如 A 委托 B 后，B 在同一分支回调 A 会被拒绝。两个并行分支可以分别访问 C。入口和全部已核验分支共享业务次数，获准的调用即使连接失败也会计数。查询与取消已有任务使用各自的独立额度。

循环、深度或总次数超限时返回 HTTP `429` 或 gRPC `RESOURCE_EXHAUSTED`，请检查委托逻辑。当前分支的限制不会随一秒频率窗口重置。缺少有效标记时，网关仍逐次执行身份、权限、任务归属和流量检查，按独立请求记录。链路预算只覆盖可核验的关系。

## 排查调用失败

| 检查顺序 | 要看什么 | 建议 |
| --- | --- | --- |
| 1. HTTP | `401`、`403`、`404` 或 `413` | 先检查[凭证、空间和目标地址](./catalog.md)，请求过大时减少附件或拆分材料 |
| 2. JSON-RPC | 即使 HTTP 为 `200`，也可能有 `error.code` 和 `error.message` | 核对版本头、方法、参数和目标能力。提示找不到任务时，核对原调用身份和任务编号 |
| 3. 任务 | `result` 中出现失败、拒绝或等待输入等状态 | 阅读任务的状态消息。需要补充输入时沿用原任务，失败或拒绝时先查原因 |
| 4. 业务结果 | 已完成但答案缺失或不准确 | 在[调用记录](../platform/observe.md)核对消息和产物，必要时联系服务负责人 |

HTTP `429` 或 gRPC `RESOURCE_EXHAUSTED` 表示业务请求在转发前受到限制。根据提示降低并发、发送频率或检查[委托关系与预算](#关联委托与限制调用)。

同一服务连续三次发生连接、DNS、TLS、上游响应超时或流空闲故障时，本网关实例暂停该服务的新业务调用，返回 HTTP `503` 或 gRPC `UNAVAILABLE`。可以继续查询或取消已有任务。网关在熔断十秒后安排自动检查，也可以从空间手动检查。HTTP OPTIONS 或 gRPC 通道连通性检查成功后恢复转发。探测只确认连通性，业务凭证和任务执行结果仍需通过实际调用核对。

网关为已认证的同空间服务调用记录结果。服务权限拒绝或目标停用时只保存调用元数据。未认证、跨空间和未知目标请求只留传输类型及状态诊断。投递开始时间表示连接已就绪，要确认业务是否执行，仍需核对目标服务的记录或任务状态。

连接、首个响应、连续事件间隔和总耗时分别受[网关额度与时限](../deployment/network.md#网关额度与时限)限制。响应开始前超时可收到 HTTP `504` 或 gRPC `DEADLINE_EXCEEDED`，流已开始时检查错误事件和调用记录。超时或断线不能证明上游已经停止处理。若已拿到任务编号，优先用原身份查询，避免重复提交和计费。
