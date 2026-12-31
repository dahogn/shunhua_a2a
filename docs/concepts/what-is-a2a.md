# A2A Server 与 Client

**A2A（Agent2Agent）** 定义了独立程序如何声明服务能力、交换消息、跟踪任务和交付结果。客户端与服务端可以使用不同的语言、框架和模型。

开发者在应用中决定调用目标、调用时机和结果的处理方式。Shunhua 提供空间目录、网关鉴权与转发，并记录经过网关的 A2A 调用。

## 一次调用中的两种角色

**Client** 发起请求，**Server** 接收并处理请求。角色取决于当前请求的方向。同一个程序可以同时实现两种角色。

```mermaid
sequenceDiagram
    participant C as 客户端
    participant S as 翻译服务
    participant T as 术语服务
    C->>S: 翻译一段技术文档
    opt 应用需要核对术语
        S->>T: 查询指定术语
        T-->>S: 返回标准译法
    end
    S-->>C: 返回译文
```

翻译服务接收翻译请求、返回译文时是 Server。它向术语服务发起新请求时是 Client。第二次调用由翻译服务的开发者实现，可以使用固定规则，也可以由模型在授权范围内选择工具。

在 Shunhua 中，可以为同一智能体启用这两种角色。程序实现 Server 和 Client 的协议行为。服务负责人登记 Agent Card，调用方用[空间凭证](../platform/identity.md)向网关表明身份。个人脚本也需要能发送 A2A 请求，可以用个人密钥进行调试。

## 程序能力和平台配置分别做什么

| 角色 | 程序实现 | 在舜华中配置 |
| --- | --- | --- |
| Server | 发布 Agent Card，在声明的接口接收请求，返回消息或任务 | [直接接入](../platform/register.md)或[通过 Connector 接入](../guides/connector.md)，授权团队调用 |
| Client | 读取目标卡片，发送请求并处理回复、补充输入或任务状态 | [配置调用身份](../guides/connect-client.md)，取得空间凭证和目标网关卡片 |
| 两者兼有 | 处理入站请求，决定何时发起新的下游请求 | 在同一智能体上启用两种角色，出站时使用自己的 Client 身份 |

例如，翻译服务收到请求，并不意味着它已具备查询术语的能力。它还要实现调用术语服务的代码。启用 Client 身份后，网关可以把这次下游调用记在翻译服务名下。

## A2A 与 MCP

A2A 用于智能体之间的通信。[MCP（模型上下文协议）](https://modelcontextprotocol.io/docs/getting-started/intro) 可用于让应用访问工具、资源和提示模板。一个服务可以同时使用两种协议。

```mermaid
flowchart LR
    C[客户端] -->|A2A 翻译请求| S[翻译服务]
    S -->|MCP 调用查询工具| M[术语库工具]
    M --> D[(术语库)]
```

在这个实现中，翻译服务通过 MCP 查询术语库。开发者也可以改用数据库 API，保持对外的 A2A 接口不变。参阅 [A2A 官方协议对照](https://a2a-protocol.org/latest/topics/a2a-and-mcp/)。

- [A2A 消息、任务与产物](./how-it-works.md)介绍一次请求的返回类型和任务续接方式。
- [如何选择接入方式](../guides/choose.md)按调用方向和网络条件选择下一步。
