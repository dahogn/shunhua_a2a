# 单机私有部署

用 Docker Compose 在一台主机上运行舜华。以下步骤会启动控制台、网关、PostgreSQL 和一个按规则整理待办事项的示例智能体。示例只在 Compose 网络内提供服务，无需模型密钥。

**已有站点**请保留原 `.env` 和数据卷，按[升级与恢复](./operations.md)操作。若只想给现有站点添加示例，直接看[在已有站点启用示例](#在已有站点启用示例)。

## 准备主机

- 获取选定版本的完整源码，解压或检出到新目录。在包含 `deploy/init.mjs` 和 `compose.private.yaml` 的仓库根目录执行命令。
- 推荐 [Docker Engine 28.1+](https://docs.docker.com/engine/release-notes/28/#2810)（Linux 容器）和 [Compose 2.24.4+](https://docs.docker.com/reference/compose-file/merge/#replace-value)（支持 `!override`）。使用独立构建器时推荐 [BuildKit 0.21+](https://github.com/moby/buildkit/releases/tag/v0.21.0)，镜像用 [COPY --chmod](https://docs.docker.com/reference/dockerfile/#copy---chmod) 设置目录和文件的读取权限。
- 首次构建需要访问镜像仓库、npm 和依赖下载源。可使用本机 Node.js 24，或[在容器中初始化](#分步安装)。
- 站点默认只监听宿主机回环地址。先限制访问范围，设置完管理员和注册策略再向团队开放。部署到远程主机时，可先通过受控隧道访问回环端口，或预先设置[内网 HTTPS 入口](./network.md)。

同机运行多套时，给每套分配独立目录、项目名和空闲端口。下表中的环境变量可在运行初始化脚本前设置。检查终端中会[覆盖文件配置的同名变量](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/)。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `COMPOSE_PROJECT_NAME` | `shunhua-private` | 区分容器、网络和数据卷 |
| `SHUNHUA_WEB_PORT` | `8080` | 控制台、文档、管理 API 和 HTTP 网关 |
| `SHUNHUA_GRPC_PORT` | `50052` | gRPC 网关 |
| `SHUNHUA_DB_PORT` | `55432` | PostgreSQL |

## 首次启动

已安装 Node.js 24 时执行以下命令。只部署平台可去掉 `--starter`。

初始化提示和示例服务默认使用中文。在初始化前设置环境变量 `SHU_LANG=en`，即可使用英文提示、卡片和回复。启用 `--starter` 时，该选择会写入生成的配置。

```sh
node deploy/init.mjs --up --starter
```

脚本生成根目录 `.env`，选择 `compose.private.yaml` 并写入独立的数据库密码、登录签名密钥和 API 主密钥。**每个站点只初始化一次**。限制文件读取权限，单独加密备份。构建中断时保留文件，排除故障后执行下面的 Compose 启动命令。

启动成功可直接[检查服务](#检查服务)。

## 分步安装

需要先改域名、调整端口或只运行网关时，执行 `node deploy/init.mjs` 只生成配置。要启用示例可追加 `--starter`。分步安装时请自行确认 Docker 中没有同名项目或数据卷。已有卷需要原配置才能恢复凭证。

若主机只有 Docker，可用下面的命令代替本机 Node.js 初始化。在 Linux 或 macOS 的 Bash 中运行。Windows PowerShell 请去掉 `--user "$(id -u):$(id -g)"`。只部署平台可去掉 `--starter`。容器会使用默认项目名和端口，多套部署请在启动前编辑生成的 `.env`。

```sh
docker run --rm --user "$(id -u):$(id -g)" --mount type=bind,source=.,target=/repo node:24-alpine node /repo/deploy/init.mjs --starter
```

确认项目名、端口和站点地址，按需[放行内网服务](./network.md#放行内网服务)，然后启动。

```sh
docker compose -f compose.private.yaml up -d --build --wait
```

## 检查服务

运行 `docker compose ps`。确认 `db`、`api`、`gateway`、`web` 均为 `healthy`，启用示例时还应有 `starter`。后续命令依靠生成的 `.env` 选择私有部署配置。

在部署主机打开 [健康检查](http://127.0.0.1:8080/api/health)，应返回 `{"database":"connected"}`。以下链接均按默认端口给出。使用自定义端口或域名时，替换为实际站点根地址。

通过 SSH 访问远程部署的默认站点时，在工作站另开终端执行 `ssh -N -L 127.0.0.1:8080:127.0.0.1:8080 HOST`，将 `HOST` 换成已核验的主机别名。保持会话打开，用工作站浏览器访问以上地址。自定义端口时保持两端端口和站点地址一致。

| 遇到的问题 | 处理方式 |
| --- | --- |
| 提示已有 `.env` 或 API 密钥目录 | 核对当前目录。首次安装使用全新源码目录，已有站点保留原文件 |
| 提示同名容器或数据库卷 | 找回原项目配置，或为新站点选择独立项目名和端口 |
| 拉取镜像或安装依赖超时 | 核对 Docker 守护进程与构建容器分别能否访问所需仓库。保留生成的 `.env`，网络恢复后重新执行 Compose 启动命令 |
| 端口被占用 | 修改生成文件中的对应端口，核对站点地址，再执行[分步安装](#分步安装)末尾的启动命令 |
| 容器未就绪 | 按[日常维护](./operations.md#日常维护)查看服务状态和日志，先排查数据库连接和迁移错误 |

## 设置首位平台管理员

1. 在[注册页](http://127.0.0.1:8080/register)创建账号。在同一浏览器打开[当前账号](http://127.0.0.1:8080/api/me)，核对 `user.email`，复制 `user.id`，再从账户菜单退出登录。
2. 在部署主机用刚复制的 ID 替换 `USER_ID`，执行后核对输出的账号 ID 和 `ADMIN`。

   ```sh
   docker compose exec api node apps/api/dist/grant-admin.js USER_ID
   ```

3. [重新登录](http://127.0.0.1:8080/login)，从账户菜单进入「平台管理 → 安全设置」。默认开放注册。可关闭注册，或先[配置邮件服务](../platform/spaces.md#配置邮件服务)再启用邀请注册。平台管理与[空间成员权限](../platform/spaces.md#空间权限)分别授予。

## 接入示例服务

运行 `docker compose ps`，确认 `starter` 为 `healthy`。若列表中没有该服务，请先[启用示例](#在已有站点启用示例)。

进入工作空间，点击「创建空间」。示例已经实现 A2A Server。在新空间进入「空间概览 → 接入智能体 → 已支持 A2A」，保留「提供服务 · Server → 直接接入」，点击「填入私有部署示例」。

![在「提供服务 · Server」中填入私有部署示例的卡片地址](../assets/starter.png)

点击「读取卡片」。核对名称「待办清单助手」和地址 `http://starter:4400/.well-known/agent-card.json`，选择「接入 Server」。

在「在线体验」发送 `核对订单；联系仓库；核对订单`。应收到「核对订单」「联系仓库」两项结果。按[快速开始](../quickstart.md)核对调用记录。

### 在已有站点启用示例

在 `.env` 中添加 `COMPOSE_PROFILES=starter`，将以下地址追加到对应配置，多项用逗号分隔。保留原有放行项。执行 `docker compose up -d --build --wait` 后回到[接入示例服务](#接入示例服务)。

| 配置 | 追加的地址 |
| --- | --- |
| `TRUSTED_AGENT_CARD_URLS` | `http://starter:4400/.well-known/agent-card.json` |
| `TRUSTED_AGENT_RPC_URLS` | `http://starter:4400/rpc` |

## 只运行网关

先准备可用的空间身份、授权和服务。已运行完整站点时，用 `docker compose stop web` 关闭控制台。分步安装时可在生成配置后执行 `docker compose up -d --build --wait gateway`，仅启动 `db`、`api` 和 `gateway`。

此时站点首页返回 503，管理 API 和健康检查仍可用。用空间凭证[读取目录和网关卡片](../reference/catalog.md)，再[调用服务](../reference/gateway.md)。如需恢复控制台，执行 `docker compose up -d --no-deps --build --wait web`，登录后核对历史记录。

向团队开放前，请完成[网络配置](./network.md)和[跨团队试用验收](./operations.md#跨团队试用验收)。
