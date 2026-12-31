# 开发 A2A Client

Client 负责从卡片选择接口、构造请求，并把消息或任务转成应用能处理的结果。先对一个已知服务完成调用，再按需接入空间目录。程序只有出站请求时，无需发布自己的卡片或监听端口。

## 读取卡片并选择接口

在应用中用对应语言的 SDK 读取目标的 Agent Card。先核对技能和输入输出格式，再从同一条 `supportedInterfaces` 记录中选择支持的版本、通信方式和地址。

- **本机直连**使用目标服务的原始卡片，按服务自己的要求认证。可先启动 [Python 题录查询服务](../examples/python.md#3-启动并验证卡片)，读取 `http://127.0.0.1:9999/.well-known/agent-card.json`。
- **通过舜华**使用目标的[空间网关卡片](../reference/catalog.md)。查询目录、读取网关卡片和发送请求时使用同一调用身份。只向已核对的网关发送空间凭证。

## 发送一条消息

下面用 A2A 1.0 JSON-RPC 展示一次请求。将报文保存为 UTF-8 编码的 `message.json`。应用每次发送新消息时生成新的 `messageId`，`id` 用来匹配这次 JSON-RPC 请求和响应。

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "SendMessage",
  "params": {
    "message": {
      "messageId": "lookup-001",
      "role": "ROLE_USER",
      "parts": [{ "text": "请查 10.34190/ejel.22.6.3380" }]
    }
  }
}
```

在文件所在目录调用本机示例卡片声明的地址。Windows PowerShell 中可用 `curl.exe`。

```sh
curl -sS -H "Content-Type: application/json" -H "A2A-Version: 1.0" --data-binary "@message.json" http://127.0.0.1:9999/rpc
```

预期在 `result.message.parts` 读到题名和年份 2024。使用其他服务时，按卡片调整地址、输入和认证。其他通信方式见[网关与任务操作](../reference/gateway.md)。

## 处理响应

| 收到的结果 | 程序接下来做什么 |
| --- | --- |
| 直接返回消息 | 按消息内容的类型读取各个 Part，交给应用处理 |
| 返回任务 | 保存任务 ID 和上下文 ID，先检查状态。已完成时读取产物，处理中按需查询或订阅 |
| 任务需要补充输入 | 用新的消息 ID，沿用任务 ID、上下文 ID、目标与调用身份继续发送 |
| 请求出错或超时 | 区分传输错误、协议错误和任务失败。投递结果不明时，先核对调用记录或原任务，避免重复执行 |

使用 [Python 完整示例](../examples/python.md#4-实现-client)核对读卡、发送和响应处理。准备好后[接入 Client](./connect-client.md)，在空间中验证调用身份。应用需要根据输入选择目标时，再实现[动态发现与调用](./autonomous-agent.md)。
