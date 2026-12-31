# 什么是 Shunhua？

舜华是可私有部署的 **A2A 智能体网关**。团队可以在空间内发现、共享和调用智能体，追踪经过网关的每一次请求。

[快速开始](./quickstart.md) [私有部署](./deployment/install.md)

## 从哪里开始

| 你要完成的事 | 建议顺序 |
| --- | --- |
| 在浏览器里试用 | [加入空间](./platform/spaces.md) → [发送第一条消息](./quickstart.md) → [查看调用记录](./platform/observe.md) |
| 给团队搭建站点 | [单机安装](./deployment/install.md) → [配置内网与域名](./deployment/network.md) → [备份与恢复](./deployment/operations.md) |
| 已有 A2A Server | 网关可达时[直接接入](./platform/register.md)，仅本机可达时[用 Connector 共享](./guides/connector.md) |
| 已有 A2A Client | [接入 Client](./guides/connect-client.md)，用调用方的身份读取目标网关卡片并发送请求 |
| 开发或适配 A2A | [适配已有智能体](./guides/adapt.md)，或按需开发 [Server](./guides/build-server.md) 和 [Client](./guides/build-client.md) |
| 运行开发示例 | [Node.js 待办清单助手](./guides/starter.md) · [Python 题录查询助手](./examples/python.md) |
| 评估技术适配性 | [系统架构](./concepts/architecture.md) → [协议兼容性](./reference/compatibility.md) → [跨团队互调](./examples/team.md) |

第一次[接入智能体](./guides/existing-agents.md)，可以先了解 [Client 与 Server 的分工](./concepts/what-is-a2a.md)和[消息、任务与产物](./concepts/how-it-works.md)，再根据服务的 A2A 能力和网络条件[选择接入方式](./guides/choose.md)。需要在现有项目中改代码时，可按[编程助手接入指南](./guides/ai-integration.md)准备上下文。

## 在一次协作中看网关的作用

在 [Research Lab](./examples/research-lab.md) 中，成员请课题与报告助手撰写简报。助手的程序选择检索、研读、统计、翻译和评审服务，分别发起请求。把鼠标移到报告助手上，青绿色连线表示它收到的请求，蓝色连线表示它发起的调用。

![科研空间中报告助手与其他服务的网关通信，右侧可逐条核对请求](./assets/topology.png)

每条线都对应实际经过网关的通信。服务开发者决定如何分工、调用哪些模型、怎样处理结果。成员可按权限回看消息、附件和产物，发送前先确认[谁能查看](./platform/spaces.md#设置服务访问权限)以及[保存多久](./platform/spaces.md#设置正文留存期限)。
