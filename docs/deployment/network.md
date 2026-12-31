# 域名、内网服务与网关限额

私有部署的宿主机端口默认只绑定 `127.0.0.1`。请核对 [Docker 端口隔离](https://docs.docker.com/engine/network/port-publishing/)和主机防火墙，尤其是 Docker Engine 28 之前的环境。团队访问时，在同一主机部署受控的 HTTPS 反向代理。站点和 gRPC 使用各自的域名，数据库端口留在本机。

```mermaid
flowchart TD
    U["浏览器、Connector 或 HTTP 客户端"] -->|HTTPS| P["站点入口"]
    G["gRPC 客户端"] -->|TLS| Q["gRPC 入口"]
    P -->|HTTP 8080| C["gateway · 入口代理"]
    C -->|页面与文档| W["web · 控制台"]
    C -->|"/api 和 /spaces"| A["api · 网关与管理 API"]
    Q -->|h2c 50052| A
    A --> D[("db · PostgreSQL")]
    A -->|直接访问| S["内网 A2A 服务"]
```

## 设置站点地址

以下示例使用默认宿主机端口。将两个域名替换为实际地址，包含协议及非默认端口，使用域名根路径。

| 部署目录 `.env` 中的设置 | 前置代理转发到 | 用途 |
| --- | --- | --- |
| `BETTER_AUTH_URL=https://agents.example.com` | `http://127.0.0.1:8080` | 登录来源、邮件链接、HTTP 网关和文档 |
| `GRPC_PUBLIC_URL=https://grpc.example.com` | `h2c://127.0.0.1:50052` | [gRPC 网关](../reference/gateway.md#grpc)，前置代理终止 TLS |

可使用源码中的 `deploy/Edge.Caddyfile`。将它作为宿主机上独立 Caddy 的配置文件，按组织策略配置[证书签发与信任](https://caddyserver.com/docs/automatic-https)。下列变量由**外层 Caddy 进程**读取，和 Compose 的 `.env` 分开设置。

```text
SHUNHUA_SITE=agents.example.com
SHUNHUA_GRPC_SITE=grpc.example.com
SHUNHUA_HTTP_UPSTREAM=127.0.0.1:8080
SHUNHUA_GRPC_UPSTREAM=127.0.0.1:50052
```

其他反向代理也要保留站点路径和业务请求头，支持 SSE 流式响应、Connector 的 WebSocket 长连接和 gRPC 的[明文 HTTP/2 上游](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#upstream-addresses)。使用私有根证书时，按 [Connector 指南](../guides/connector.md#登录并发布)配置工作站信任。

更新站点地址后执行 `docker compose up -d --build --wait`，使 API 与构建时生成的文档地址一致。验证 `/api/health` 和[网关卡片](../reference/catalog.md)中的地址。启用控制台时再检查 HTTPS 登录和 `/llms.txt`。网关模式可在命令末尾指定 `gateway`，恢复控制台时[重新构建 web](./install.md#只运行网关)。

## 登录来源与可信代理

登录日志和登录限流默认使用 `gateway` 看到的直连地址。若所有登录都显示同一代理地址，按以下步骤核对。

1. 在最外层入口清除客户端传入的 `X-Real-IP`、`Forwarded` 和 `X-Forwarded-*`。用实际连接地址设置 `X-Forwarded-For`，按已校验的站点和协议设置 `X-Forwarded-Host`、`X-Forwarded-Proto`。后续受信代理向右追加各自看到的连接地址。
2. 经 HTTPS 入口登录，打开「平台管理 → 登录日志」查看来源。确认只有受控代理能从这些地址连到 `gateway`。若其他客户端也能从同一 Docker 网关或 NAT 地址直连，先隔离入口。
3. 在 `.env` 中设置 `SHUNHUA_TRUSTED_PROXIES`，用空格分隔实际代理 IP 或专用网段。例如 `SHUNHUA_TRUSTED_PROXIES=192.0.2.10/32 192.0.2.11/32`。
4. 执行 `docker compose up -d --no-build --wait gateway`，用不同客户端登录核对来源。对受信连接，入口会[从右向左解析转发链](https://caddyserver.com/docs/caddyfile/options#trusted-proxies-strict)，把首个非代理地址传给 API。

## 放行内网服务

直接接入时，从 **`api` 容器**确认目标可达。容器内的 `127.0.0.1` 指向容器自身。仅在开发者工作站回环地址监听的服务，可以通过 [Connector 共享](../guides/connector.md)。

**内网地址放行对整个站点生效。** 各空间都可尝试接入放行的地址。敏感服务应启用[上游认证](../platform/register.md#上游认证)，另行配置[空间权限](../platform/spaces.md#设置服务访问权限)。公网地址默认允许访问，内网隔离要求请在网络层限制 `api` 出站。上游使用私有 CA 时，分别核对工作站和容器内对应客户端的证书信任。

按用途将实际内网地址添加到 `.env`。每类多个地址用逗号分隔，已有 `starter` 等放行项需保留。卡片与业务接口分别匹配完整 URL，检查协议、端口、路径和末尾斜杠。内网邮件中继按主机和端口匹配。

```text
TRUSTED_AGENT_CARD_URLS=https://translate.intra.example.com/.well-known/agent-card.json
TRUSTED_AGENT_RPC_URLS=https://translate.intra.example.com/rpc
TRUSTED_OAUTH_TOKEN_URLS=https://identity.intra.example.com/oauth/token
TRUSTED_SMTP_SERVERS=smtp.intra.example.com:587
```

生产环境请使用 HTTPS。携带凭证的明文 HTTP 仅限已放行的内网地址。OAuth 取令牌使用独立的完整 URL 放行表，要求 HTTPS，测试时可显式放行回环 HTTP 地址。令牌端点应直接返回结果。业务接口的 mTLS 客户端证书只发往已核准的服务，令牌端点使用网关的系统信任链。

执行 `docker compose up -d --no-build --wait gateway`。在空间[读取卡片并接入服务](../platform/register.md)，再用「在线体验」发送一次可共享的测试消息。读取卡片成功仅验证卡片地址，实际调用才能验证业务接口和上游授权，可能产生推理费用。邮件服务请在[安全设置](../platform/spaces.md#配置邮件服务)中另行试发。

### 信任企业 CA 签发的 HTTPS 上游

若工作站能打开卡片，`api` 容器却提示无法验证签发者，请同时检查服务端证书链和域名。确需额外的根证书时，从受信渠道核验 CA 公共证书，保存到部署目录上一级的 `intranet-ca.pem`。只挂载公共证书，确保容器内 `node` 用户可读。

在 `compose.private.yaml` 的 `api.environment` 添加一项 [NODE_EXTRA_CA_CERTS](https://nodejs.org/api/cli.html#node_extra_ca_certsfile)，并替换同一服务的 `volumes`，保留其他字段。下面只列出要设置的两处。

```yaml
services:
  api:
    environment:
      NODE_EXTRA_CA_CERTS: /run/intranet-ca.pem
    volumes: !override ['../intranet-ca.pem:/run/intranet-ca.pem:ro']
```

仅在宿主机 `.env` 写入该变量无法传入容器。执行 `docker compose up -d --no-build --wait gateway` 后，用实际 HTTPS 地址重新读取卡片并核对业务接口。将这份 Compose 配置和 CA 证书纳入[备份与升级](./operations.md#备份)清单。

## 网关额度与时限

在 `.env` 中按需设置下表的整数值，执行 `docker compose up -d --no-build --wait gateway`。此命令会一并更新配置有变化的 `api` 容器，操作前请等待在途请求结束。

| 配置 | 默认值 | 含义 |
| --- | --- | --- |
| `GATEWAY_CALLER_RPS` / `GATEWAY_TARGET_RPS` | 32 / 128 | 同一身份调用同一目标、所有身份调用同一目标的每秒请求数 |
| `GATEWAY_CALLER_CONCURRENCY` / `GATEWAY_TARGET_CONCURRENCY` | 8 / 32 | 以上两个范围内的在途请求数 |
| `GATEWAY_CONNECT_TIMEOUT_MS` | 8000 | 建立连接，含域名解析与安全握手 |
| `GATEWAY_FIRST_FRAME_TIMEOUT_MS` | 60000 | 连接就绪到首个完整回复或流式事件 |
| `GATEWAY_IDLE_TIMEOUT_MS` | 60000 | 等待下一条流式事件 |
| `GATEWAY_TOTAL_TIMEOUT_MS` | 300000 | 单次操作，含分段读取和等待客户端接收 |
| `GATEWAY_CONNECTION_IDLE_MS` | 15000 | 上游空闲连接保留时间，设为 0 关闭复用 |
| `GATEWAY_CHAIN_MAX_DEPTH` | 8 | 单条已核验委托分支的最大层数，入口为第 1 层 |
| `GATEWAY_CHAIN_MAX_CALLS` | 64 | 入口和全部已核验分支共享的业务调用总数 |

除空闲连接保留时间可设为 0 外，均使用正整数。频率和并发按单个 API 实例计数。网页和个人密钥共用身份，切换协议或轮换密钥也共用额度。消息、订阅和任务列表共用业务额度，`GetTask` 和 `CancelTask` 各有同样大小的独立额度。超限立即拒绝。委托预算只适用于[网关已核验的关联](../reference/gateway.md#关联委托与限制调用)。

业务连接按目标、同步版本、接口地址和获准的 IP 隔离。HTTP 和 gRPC 各缓存至多 128 组，每组最多 4 个空闲 HTTP 连接或 1 个 gRPC 通道。上游可能提前关闭连接。若连接失效或请求超时，先[核对原任务](../reference/gateway.md#排查调用失败)，避免重复提交。

上线前请完成[备份与跨团队试用](./operations.md)。
