# Research Lab

六个独立的科研智能体各自提供 A2A 服务，也能通过舜华调用同事。想先了解协作，可阅读[一次多级委托](../docs/examples/research-lab.md)、[六个角色的实现](./collaboration.md)和[研究结论与证据](./evidence.md)。只想体验平台时，直接运行[免模型的待办示例](../README.md#快速开始)。

## 准备联调环境

在可信开发主机的仓库根目录操作。使用[开发环境](../CONTRIBUTING.md#启动开发环境)的 Compose 配置，预留 8080、50052、55432 和 43301–43306。与[私有部署](../docs/deployment/install.md)分开目录和数据卷。Linux 上请确保容器中的 `node` 用户能读写 API 密钥目录，并能读取挂载给各服务的凭证。

1. 安装 Node.js 24、pnpm 和 Docker Compose，执行 `npm ci --prefix lab`。在未设置 `TRUSTED_AGENT_CARD_URLS` 和 `TRUSTED_AGENT_RPC_URLS` 的终端操作，让 API 读取集群生成的放行列表。已有集群先执行 `pnpm lab:check`。
2. 首次初始化时，在根目录 `.env` 配置 `DEEPSEEK_API_KEY`。也可使用 `Deepseek_key`，前者优先。`DEEPSEEK_MODEL` 默认是 `deepseek-flash`。仅在本机保管真实密钥。
3. 首次部署或修改服务后执行下面的命令。初始化会构建并启动平台和六个服务，创建 Research Lab 空间，登记每个角色的 Server 和 Client。再次运行复用原身份。

```sh
pnpm lab:up
docker compose --profile lab ps
pnpm lab:check
```

确认服务健康、六个身份均可读取目录与卡片、查询任务列表。协议检查会验证上游鉴权，无需发起推理。若 gRPC `ListTasks` 失败，按输出的 Trace ID 在「调用记录」核对网关结果和客户端收件阶段。通道未就绪时请求尚未发出。

登录返回 HTTP 429 时，按限流提示等待后再检查。检查命令会登录集群账号，避免短时间连续执行。

## 选择验证方式

| 目标 | 操作 |
| --- | --- |
| 单元测试与类型检查 | `npm --prefix lab run check` 和 `npm --prefix lab test` |
| 联调开发站点 | 保持集群运行，在根目录准备好工作区依赖并启动 `pnpm dev`。等[健康检查](http://127.0.0.1:5173/api/health)返回 `connected`，另开终端执行 `pnpm lab:check --dev`。两端共用开发库、主密钥和智能体配置 |
| 浏览器回归 | 按[贡献指南](../CONTRIBUTING.md#验证改动)执行 `pnpm test:e2e`。默认使用确定性输入，覆盖并发、追踪中断和委托标记缺失。运行前核对终端中 `LAB_LIVE` 和 `LAB_SCENARIO` 均为空 |
| 调整集群配置 | 更新模型密钥或由负责人轮换 Client 密钥后执行 `node lab/setup.ts --init-only`。若只有容器无法检索，可在根目录 `.env` 设置 `LAB_HTTPS_PROXY` 指向容器能访问的学术服务代理，再执行同一命令 |

## 查看一次委托

用 `research@shunhua.test` 登录[本地集群](http://127.0.0.1:8080)或[开发站点](http://127.0.0.1:5173)。初始随机密码只保存在本机 `lab/.env.keys/password`。进入「Research Lab → 调用拓扑」，从「历史会话」打开已有任务，或从「调用记录」按时间定位。

1. 选择「当前会话」，点击连线，在「通信记录」查看委托与返回的产物。「整个空间」可查看同一时段的其他请求。
2. 在「调用信息」核对每跳的 Trace ID 和父 Span，再对照已核验的上下游关系。追踪中断时仍沿[已核验的委托](../docs/platform/observe.md#核对调用关系)逐条检查。
3. 分别检查任务终态、来源 DOI 和模拟样本的统计结果。检索工具读取 Crossref 与 Europe PMC 的题录和可用摘要，全文依据和因果判断需要人工复核。

查看题目用 `node lab/check.ts --scenarios`。复核已完成的任务时，从「调用信息」复制本人的入口调用 ID，替换 `CALL_ID`。下面的命令核对协议事件、产物和画布，并将结果导出至 `lab/results`，无需重新推理。核对指定场景时可追加 `--scenario report` 等参数。

```sh
node lab/check.ts --verify CALL_ID
```

完整复核需要本人入口会话、可读的协议事件、委托回执与画布中的任务归属。若提示「画布缺少可核对的任务归属」，可按时间范围在「通信记录」查看有权读取的消息。缺少这些证据时，不能据此认定任务复核通过。

## 真实推理与费用

**提交真实任务、续答或启用真实对话测试都会产生模型费用。** 在「调用拓扑」中点击「新建会话」，选择课题与报告助手，提交已脱敏的材料。也可运行 `pnpm lab:live --scenario report`。其他场景有跨语综述 `bilingual`、数据核算 `data`、投稿审查 `review` 和争议复核 `conflict`。

记下入口调用 ID 和首个任务 ID。需要补充输入时，在原命令后追加 `--resume TASK_ID --input "补充材料"`，替换任务 ID 和材料。超时后先按原请求复核收件。网页「停止接收」只断开当前连接。要终止计算，点击「取消任务」，以各服务确认的状态为准。

浏览器场景使用独立终端，设置 `WEB_URL=http://127.0.0.1:8080` 后运行 `pnpm exec playwright test tests/e2e/research-lab.spec.ts`。设置 `LAB_OBSERVE` 为已有入口调用 ID 可只读回看，多项用逗号分隔。设置 `LAB_SCENARIO=report` 会发起真实报告任务。另有 `LAB_LIVE=1` 可启用网关测试中的真实对话和订阅取消。完成后关闭该终端。

## 预算和数据

每个入口及其分支共享截止时间，默认 4 分钟。每个服务默认并发 3 项任务，每项最多 24 次模型请求，每个 UTC 日最多 100 次。具体设置见 [Compose 配置](./compose.yaml)。

模型会收到输入和必要上下文，委托与外部检索也可能传出材料。请保护根目录 `.env`、`apps/api/.env.keys`、`lab/.env.keys`、任务卷及导出结果。服务只读挂载模型配置和本身份凭证。任务含对话与产物，按最近更新保留 30 天，写入时清理。服务重启会将中断的推理标为失败。
