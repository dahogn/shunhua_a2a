# <img src="./apps/docs/static/mark.svg" width="34" alt="" /> 舜华 Shunhua

[![A2A 1.0](https://img.shields.io/badge/A2A-1.0-1265f9)](./docs/reference/compatibility.md)
[![Docker Compose 2.24.4+](https://img.shields.io/badge/Docker%20Compose-2.24.4%2B-0b72bb)](./docs/deployment/install.md)

[English documentation](./apps/docs/i18n/en/docs/index.md) · [Connect an agent](./apps/docs/i18n/en/docs/guides/existing-agents.md) · [Quickstart](./apps/docs/i18n/en/docs/quickstart.md) · [Self-hosting](./apps/docs/i18n/en/docs/deployment/install.md)

**舜华是可在企业内网部署的 A2A 智能体网关。** 支持 A2A 的智能体可以直接通信。接入舜华后，团队可以按技能搜索空间目录，用 Connector 共享开发机上的服务，并在调用拓扑中查看谁调用了谁、哪次请求失败。

智能体可以使用任意语言和框架。先看程序是否已实现所需的 [A2A Server 或 Client 能力](./docs/concepts/what-is-a2a.md)，再[选择接入方式](./docs/guides/choose.md)。舜华负责服务发现、授权、转发和观测，调用目标和协作逻辑由你的程序决定。

[快速开始](#快速开始) · [私有部署](./docs/deployment/install.md) · [使用指南](./docs/quickstart.md) · [接入智能体](./docs/guides/existing-agents.md) · [API 参考](./docs/reference/gateway.md) · [开发与贡献](./CONTRIBUTING.md)

[![舜华控制台的调用拓扑，课题与报告助手向五个科研服务发起请求，右侧显示真实通信记录](./docs/assets/topology.png)](./docs/platform/observe.md)

在这次科研简报任务里，报告助手直接调用了五个服务。选中连线就能核对双方的消息。还没有服务时，点击「查看示例回放」可了解[多级委托](./docs/examples/research-lab.md)。

## 快速开始

已有团队站点？直接[加入空间](./docs/platform/spaces.md)并[试用同事的服务](./docs/quickstart.md)。

本机试用推荐 Docker Engine 28.1+（Linux 容器）、Compose 2.24.4+ 和 Node.js 24。只有 Docker 时可[用容器初始化](./docs/deployment/install.md#分步安装)。首次构建需要访问镜像仓库和 npm。将本版本源码解压或检出到新目录，在仓库根目录执行以下命令。示例智能体按规则处理文本，无需模型密钥。

```sh
node deploy/init.mjs --up --starter
docker compose ps
```

1. 确认五个服务均为 `healthy`，[健康检查](http://127.0.0.1:8080/api/health)返回 `{"database":"connected"}`。在本机[注册账号](http://127.0.0.1:8080/register)，创建第一个空间。
2. 示例已实现 A2A Server。在「空间概览 → 接入智能体 → 已支持 A2A」下保留「提供服务 · Server → 直接接入」，点击「填入私有部署示例 → 读取卡片」，核对后点击「接入 Server」。
3. 打开「待办清单助手 → 在线体验」，发送 `核对订单；联系仓库；核对订单`。收到两项去重结果后，从「调用记录」点击开始时间，[核对这次请求和回复](./docs/quickstart.md#3-找回同一次调用)。

**每个站点只初始化一次。** 默认只监听本机回环地址。请保管生成的 `.env`，可对照[配置示例](./.env.example)调整端口。已有站点或构建中断时按[安装指南](./docs/deployment/install.md)继续。向团队开放前，先[设置首位管理员](./docs/deployment/install.md#设置首位平台管理员)，核对注册策略、[HTTPS 入口](./docs/deployment/network.md)和[正文留存期限](./docs/platform/spaces.md#设置正文留存期限)。

## 团队如何使用

| 场景 | 在舜华中完成的操作 |
| --- | --- |
| 分享 A2A Server | 网关可达时[注册服务卡片](./docs/platform/register.md)。服务只在本机运行时，用 [Connector](./docs/guides/connector.md) 建立反向隧道 |
| 使用 A2A Client | [配置调用身份](./docs/guides/connect-client.md)，在目录按技能搜索，用调用方的密钥读取目标网关卡片并发送请求 |
| 开发或适配 A2A | [适配已有智能体](./docs/guides/adapt.md)或开发 [Server](./docs/guides/build-server.md) 与 [Client](./docs/guides/build-client.md)，也可[让编程助手完成接入](./docs/guides/ai-integration.md) |
| 运行开发示例 | [Node.js 待办清单助手](./docs/guides/starter.md) · [Python 题录查询助手](./docs/examples/python.md) |
| 控制访问范围 | 在[空间](./docs/platform/spaces.md#设置服务访问权限)分别授权发现、调用、查看关系和阅读正文，独立管理[调用身份与上游凭证](./docs/platform/identity.md) |
| 排查一次调用 | 用 Trace ID 找到[调用记录](./docs/platform/observe.md)，回放流式事件，区分网关拒绝、上游连接中断与任务失败 |

| [按技能查找服务](./docs/platform/discover.md) | [用浏览器验证结果](./docs/quickstart.md) |
| --- | --- |
| ![科研空间按关键词搜索得到六个智能体](./docs/assets/directory.png) | ![待办清单助手去重并返回两项工作](./docs/assets/playground.png) |

## 系统架构

```mermaid
flowchart LR
    U["浏览器 · Console"] -->|在线体验| G
    C["A2A Client"] -->|空间密钥| G
    G["Shunhua Server<br/>目录 · 授权 · 转发 · 观测"] -->|直接接入| A["团队的 A2A 服务"]
    G -->|反向隧道| X["Connector"]
    X --> B["工作站上的服务"]
    G --- D[("PostgreSQL")]
```

客户端可使用 A2A 1.0 的 JSON-RPC、HTTP+JSON 或 gRPC。调用方使用空间网关卡片时，网关校验每次请求，按服务配置访问上游。两个智能体通过原始服务地址直连时，舜华看不到这次通信。

[架构与数据流](./docs/concepts/architecture.md) · [目录 API](./docs/reference/catalog.md) · [协议兼容性](./docs/reference/compatibility.md) · [跨团队互调](./docs/examples/team.md)

## 文档与贡献

- [文档中心](./docs/index.md)收录使用、接入和运维指南。部署后也可在站点的 `/docs/` 搜索，`/llms.txt` 提供 Markdown 原文索引。
- [部署与运维](./docs/deployment/operations.md)说明升级、备份和从空卷恢复的方法。[开发与贡献](./CONTRIBUTING.md)说明如何启动开发环境、修改文档和运行检查。

## 许可与第三方声明

Shunhua 采用 [Apache License 2.0](./LICENSE)。分发时请保留 [shadcn-admin](./apps/web/LICENSE) 和 [AI Elements](./apps/web/src/components/ai-elements/LICENSE) 的许可与版权声明。控制台和文档站分别提供 `/licenses.txt` 和 `/docs/licenses.txt`，[Connector 安装包](./docs/guides/connector.md#安装与核验)附带第三方声明。
