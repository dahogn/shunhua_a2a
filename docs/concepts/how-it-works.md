# A2A 消息、任务与产物

在 [A2A 1.0](https://a2a-protocol.org/v1.0.0/specification/) 中，客户端用 **Message** 发送输入。普通的 `SendMessage` 请求成功后，服务可以直接回复一条消息，也可以返回一个 **Task**。任务包含当前状态，并可通过 **Artifact** 交付结果。

以下示例以文本翻译为例，只展示协议对象。完整的 HTTP 请求和 JSON-RPC 报文见[网关接口参考](../reference/gateway.md)。

## 读取 Agent Card

客户端从 Agent Card 读取服务的技能、输入输出格式、认证要求和接口。通过 Shunhua 调用时，使用目标服务的[空间网关卡片](../reference/catalog.md)。

| 字段 | 用途 |
| --- | --- |
| `skills` | 查看技能描述、示例和技能支持的输入输出格式 |
| `defaultInputModes`、`defaultOutputModes` | 技能没有单独声明格式时，使用这些默认值 |
| `supportedInterfaces` | 选择协议版本、传输方式和调用地址 |
| `capabilities.streaming` | 判断是否支持流式响应 |

```mermaid
sequenceDiagram
    participant C as 客户端
    participant G as Shunhua
    participant S as 翻译服务
    opt 未指定网关卡片地址
        C->>G: 查询目录
        G-->>C: 返回候选服务和网关卡片地址
    end
    C->>G: 读取所选服务的网关卡片
    G-->>C: 返回服务能力和网关接口
    C->>G: SendMessage
    G->>S: 校验权限后转发
    S-->>G: Message 或 Task
    G-->>C: 返回结果
```

## 发送 Message

`messageId` 标识一条消息。`role` 表示消息方向，客户端发送 `ROLE_USER`，服务端回复 `ROLE_AGENT`。程序发起的请求同样使用 `ROLE_USER`，网关根据凭证识别具体调用方。

消息由一个或多个 Part 组成，可按服务声明发送文本、文件或结构化数据。以下是 `SendMessage` 请求中的 `params.message`。

```json
{
  "messageId": "msg-1",
  "role": "ROLE_USER",
  "parts": [{ "text": "翻译：服务已启动。" }]
}
```

## 处理响应

| 返回字段 | 客户端处理 |
| --- | --- |
| `result.message` | 读取 `parts` 取得直接回复 |
| `result.task` | 保存任务及上下文标识，检查 `status.state`。首次响应就可能包含已完成的任务 |

### 补充输入

示例服务需要确认目标语言，返回下面的 `result.task`。

```json
{
  "id": "task-7",
  "contextId": "ctx-3",
  "status": {
    "state": "TASK_STATE_INPUT_REQUIRED",
    "message": {
      "messageId": "msg-2",
      "role": "ROLE_AGENT",
      "parts": [{ "text": "请指定目标语言。" }]
    }
  }
}
```

客户端使用原调用身份，向同一空间中的同一目标再次发送 `SendMessage`。新消息分配新的 `messageId`，`taskId` 取自上次返回的 `task.id`，`contextId` 沿用原值。

```json
{
  "messageId": "msg-3",
  "taskId": "task-7",
  "contextId": "ctx-3",
  "role": "ROLE_USER",
  "parts": [{ "text": "英语" }]
}
```

### 读取 Artifact

任务完成后，从 `artifacts` 读取服务返回的产物。每份产物都有自己的 `artifactId`，内容也由 Part 组成。

```json
{
  "id": "task-7",
  "contextId": "ctx-3",
  "status": { "state": "TASK_STATE_COMPLETED" },
  "artifacts": [
    {
      "artifactId": "translation-1",
      "name": "译文",
      "parts": [{ "text": "The service has started." }]
    }
  ]
}
```

任务进入终态后，客户端可沿用 `contextId` 继续同一会话，发送新消息时省略已结束任务的 `taskId`。详见 [A2A 任务生命周期](https://a2a-protocol.org/latest/topics/life-of-a-task/)。

### 跟踪长任务

取得任务 ID 后，可以通过 `GetTask` 查询状态。对支持流式响应的服务，可使用 `SendStreamingMessage` 发起调用，或用 `SubscribeToTask` 订阅已有任务。产物可能分块到达，任务是否结束以任务状态为准。

## 核对调用记录

示例中的两次 `SendMessage` 对应两条网关调用记录，关联同一项任务。打开「调用记录」的协议视图，按以下字段核对。

| 调用 | 消息 ID | 任务 ID | 返回状态 |
| --- | --- | --- | --- |
| 提交翻译 | `msg-1` | `task-7` | 等待输入 |
| 指定目标语言 | `msg-3` | `task-7` | 已完成，返回译文 |

在「调用拓扑」中查看通信双方，在「调用记录」中核对每次请求的标识和响应。仅凭调用时间接近，无法推断多个服务之间的任务归属。

[返回概述](../index.md) · [A2A 调用角色](./what-is-a2a.md) · [在线体验](../quickstart.md) · [构建 Server](../guides/build-server.md) · [构建 Client](../guides/build-client.md)
