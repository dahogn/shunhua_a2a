# 升级、备份与恢复

保留站点的完整源码版本、原 `.env` 和数据库备份。**只在已核对项目名和数据卷的部署目录执行命令。** 只运行网关时，给整站的 `docker compose up` 命令追加 `gateway`，避免一并启动控制台。

## 日常维护

| 场景 | 操作 | 验证 |
| --- | --- | --- |
| 查看状态 | `docker compose ps` | 核对项目名、服务健康与端口 |
| 重启网关和 API | `docker compose restart api gateway` | 等待服务恢复，再访问 `/api/health` |
| 修改站点地址或源码 | 先[备份](#备份)，再按[升级](#升级)重建 | 核对网关卡片。启用控制台时再检查登录和 `/llms.txt` |
| 调整代理、放行列表或限额 | 参照[网络配置](./network.md)应用修改 | 核对登录来源、读取卡片和业务调用 |
| 暂停整套服务 | `docker compose stop` | 保留原容器和数据，执行 `docker compose up -d --wait` 恢复 |

`docker compose down` 会移除容器和网络，保留命名卷。**加上 `-v` 会删除数据库卷。** 检查故障时，在受控终端运行 `docker compose logs --tail=100 api gateway`。对外提供诊断信息前，移除凭证、请求正文、个人信息和内部地址。

## 备份

1. 记录源码提交、镜像、项目名、站点域名、配置与证书。限制新流量，等待在途请求结束，记录结果仍不明确的任务编号。
2. 将原 `.env`、入口配置和证书材料加密备份到受限位置。数据库备份可能含账号、会话和通信正文，单独加密保存并按组织策略清理。外部智能体的任务存储和工作站设备密钥由各自负责人保护。
3. 在 **Bash 或 Windows 的 cmd.exe** 中逐行执行，保证二进制重定向。先确认上级目录受限且有足够空间，每次使用新的归档文件名。下例先停写，再创建并检查 [PostgreSQL 17 自定义归档](https://www.postgresql.org/docs/17/app-pgdump.html)。

```sh
docker compose stop gateway api
docker compose exec -T db pg_dump -U shunhua -d shunhua -Fc > ../shunhua.dump
docker compose exec -T db pg_restore --list < ../shunhua.dump
```

检查每一步的退出状态、归档目录、文件大小和校验值。定期在隔离空库演练恢复。若本次只做备份，执行 `docker compose up -d --wait` 恢复服务，再[检查服务](./install.md#检查服务)。

### 保护原配置

- `API_KEY_MASTER` 用来解密个人、智能体、上游和邮件凭证。恢复时必须使用与备份匹配的原主密钥。
- `BETTER_AUTH_SECRET` 用于登录签名，更换会影响已有会话。
- `POSTGRES_PASSWORD` 用于空卷初始化。轮换已有数据库密码时，需同步修改数据库角色和应用连接配置。

## 升级

1. 完成备份，记录尚未确认的任务。把目标版本源码放入新目录，核对配置和数据库主版本。跨 PostgreSQL 主版本升级需单独规划。
2. 将原 `.env` 安全放到新目录，核对项目名与原数据卷。保留原目录及升级前备份。
3. 在新目录执行 `docker compose up -d --build --wait`。API 启动前自动应用数据库迁移。执行 `docker compose ps`，按下方[恢复后核对](#恢复后核对)检查，再开放入口。

若迁移或启动失败，保留现场和日志。使用升级前源码、配置与备份在新卷中[恢复](#从备份恢复)，验证通过后切换入口。切换期间只允许一套系统收发业务。

## 从备份恢复

使用隔离主机、与备份对应的源码和原 `.env`。演练时限制对真实服务和邮件中继的网络访问，避免恢复的后台任务接触真实业务。同机演练请在新目录更换项目名和三个宿主机端口，核对站点地址、可信代理与数据卷，保留原卷。

**只向全新空库导入可信备份。** 先仅启动数据库，确认查询结果是 `0`。若库中已有表，停止并检查目标环境。

```sh
docker compose -f compose.private.yaml up -d --wait db
docker compose exec -T db psql -U shunhua -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'"
```

在 Bash 或 Windows 的 cmd.exe 中核对归档路径，按[单事务还原](https://www.postgresql.org/docs/17/app-pgrestore.html)方式导入。

```sh
docker compose exec -T db pg_restore -U shunhua -d shunhua --exit-on-error --single-transaction < ../shunhua.dump
```

仅在还原成功后执行 `docker compose up -d --build --wait`。先限制客户端访问，完成核对后再切换流量。

## 恢复后核对

- **站点和授权**。核对 `/api/health` 和[网关卡片](../reference/catalog.md)中的地址。启用控制台时再检查登录和文档索引。复核备份之后的账号停用、撤权、会话注销、密钥轮换和删除操作，必要时重新执行。
- **凭证解密**。请密钥持有人在受控终端私下核对备份前的测试密钥能否[再次查看](../platform/identity.md#创建和使用密钥)，或调用需要原上游令牌的测试服务。用原密钥调用匿名示例只能验证摘要鉴权。若解密失败，先暂停写入，核对原 `API_KEY_MASTER`。
- **服务和任务**。检查原凭证仍可按授权调用，按[原配置重连 Connector](../guides/connector.md#离线与恢复)并核对智能体编号。恢复相应服务的任务存储。用原身份查询已有任务，确认其他身份无法读取，结果未知时先核实收件情况。
- **可见范围**。检查仅有发现权限的用户无法调用服务，历史记录、正文与回放符合[服务权限和留存设置](../platform/spaces.md#设置服务访问权限)。

## 跨团队试用验收

使用演示空间、临时身份、[示例数据](../examples/team.md)和两台能访问同一站点的工作站。建议让首次接触项目的团队独立操作。

1. 部署者完成[全新安装](./install.md)、管理员设置和[双域名入口](./network.md)验证。两名开发者分别直接接入服务和使用 Connector 共享本机服务。从另一台机器发现并调用目标，核对消息编号、Trace ID 和回复文本。再试[由本机智能体主动调用同事的服务](../guides/connector.md#让本机智能体主动调用同事的服务)。
2. 按示例给第三位成员授予两个服务的复核权限，核对调用关系。中断一条隧道，按[排障指南](../platform/observe.md#排查一次失败)核对投递状态。重连后检查身份与实际收件次数。待办示例直接返回消息。验收任务恢复时，另选返回 Task 的服务，核对原任务编号、状态和产物。
3. 用本页流程完成备份和隔离恢复。记录版本、系统和网络条件。服务与身份就绪后，两条接入路径分别从提交 Server 配置或执行 `shunhua connect` 起计时，直至另一人收到符合预期的回复。单独记录准备耗时、失败位置和重试原因，分享前清理敏感信息。
