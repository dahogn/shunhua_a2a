# 开发与贡献

这里介绍如何修改舜华本身。要把自己的智能体接入已有站点，请从[接入指南](./docs/guides/existing-agents.md)开始。为团队安装请看[私有部署](./docs/deployment/install.md)。

## 启动开发环境

准备 Git、Node.js 24 最新补丁版和带 Compose 插件的 Docker。缺少 pnpm 时，可用 `npm install --global pnpm@10.33.0` 安装[仓库指定的版本](./package.json)。以下命令均在仓库根目录执行。

开发环境使用 [compose.yaml](./compose.yaml) 的本地数据库。全新检出后可以直接启动，无需准备 `.env`、模型密钥或管理员账号。同机有私有部署时，请先确认开发目录、Compose 项目名和数据库端口相互独立。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

1. 等待数据库迁移、共享包和文档构建完成。Web 可能先于 API 启动，等[健康检查](http://127.0.0.1:5173/api/health)返回 `{"database":"connected"}`。
2. 在[开发站点](http://127.0.0.1:5173/register)注册测试账号并创建空间。要接入[待办清单助手](./docs/guides/starter.md)，在专用终端将 `TRUSTED_AGENT_CARD_URLS` 和 `TRUSTED_AGENT_RPC_URLS` 分别设为模板的完整卡片和 RPC 地址，再重启 `pnpm dev`。两项设置会覆盖科研集群的放行列表，切换到 Lab 前请关闭该终端。
3. 修改 Web 或 API 源码后观察终端的重新编译结果。改动共享包后重启 `pnpm dev`。按 Ctrl+C 停止开发服务，数据库容器继续运行。

启动失败时，先检查本机端口 5173（Web）、3000（HTTP）、50051（gRPC）和 55432（PostgreSQL），再核对当前终端的 `DATABASE_URL` 和 Compose 项目。开发 API 从进程环境读取配置，默认在 `apps/api/.env.keys` 保存本地加密密钥，随数据库一起保管。

## 修改界面文案与文档

组件用 `useT()` 取得翻译函数，纯函数用 `translate()`。将完整中文句子和命名参数写入对应的英文词典，计数用 `count`。保持路由、状态判断、用户数据与协议报文独立于显示语言。浏览器测试按场景显式指定语言。

公开文章在 [中文目录](./docs/index.md) 和 [英文目录](./apps/docs/i18n/en/docs/index.md) 使用相同的相对路径。新增章节时同步导航和英文摘要，按目标语言的标题核对页内链接。构建后用 `pnpm docs:check` 核对两份索引、原文和插图。

## 验证改动

基础检查可以在全新安装依赖后独立运行。先构建以生成 Prisma Client、共享包和站点产物。单元测试会执行示例命令，需要 Bash 和支持 [`--fail-with-body`](https://curl.se/docs/manpage.html#--fail-with-body) 的 curl 7.76+。Windows 使用 Git for Windows 和系统 curl。

```sh
pnpm lint
pnpm build
pnpm docs:check
pnpm test
```

浏览器验收前先停止开发服务，确认使用可丢弃的本地开发库且 `WEB_URL` 未设置。下列用例会启动两个模板服务，验证成员共享、试用、委托和只读复核，无需模型。Linux 首次安装 Chromium 时可加 `--with-deps` 安装系统依赖。

```sh
pnpm exec playwright install chromium
pnpm test:e2e tests/e2e/community.spec.ts
```

| 改动范围 | 追加验证 |
| --- | --- |
| Connector | 使用 Go 1.26 或更高版本运行 `go -C connector test ./...`。联调时解锁系统凭据库，运行 `pnpm test:connector`。 |
| 控制台下载 | Docker 构建自动打包。使用本机 Vite 时，在启动或构建前执行 `go -C connector run ./pack -web`，Connector 源码变化后重新执行。 |
| Research Lab | `npm ci --prefix lab` 后运行 `npm --prefix lab run check` 和 `npm --prefix lab test`。 |
| 完整浏览器回归 | 按 [Research Lab](./lab/README.md) 准备六个服务及 Lab 依赖，`pnpm lab:check` 通过后运行 `pnpm test:e2e`。真实模型测试需单独启用，会产生费用。 |

### 私有部署验收

准备好 Docker、工作区依赖和 Chromium。下列脚本会在临时 Compose 项目中创建身份与卷，结束时清理。按需选择一项，逐项执行以免端口冲突。

| 验收目标 | 命令 | 预留端口 |
| --- | --- | --- |
| 关闭 Console 后两个服务互调，恢复后查记录 | `node tests/deploy/standalone.mjs` | 4173、50414、55414 |
| 加入本机服务，验证双向委托 | `node tests/deploy/standalone.mjs --connector` | 同上，另需 5238、5240 |
| HTTPS、gRPC、可信代理及跨卷恢复 | `node tests/deploy/recovery.mjs` | 4184、50424、55424、54430、54431、5238、5240 |

后两项需解锁系统凭据库并先执行 `go -C connector build -trimpath -o ../tmp/ .`，也可用 `SHUNHUA_TEST_BINARY` 指定已核验的程序绝对路径。恢复演练需要 Git 工作树，会一并验证构建目录中尚未暂存的源码、文档和图片。

## 维护公开文档

- 在 [docs](./docs/index.md) 的同一份 Markdown 中维护网页和原文。新增页面同时更新[发布清单](./apps/docs/sidebars.js)里的阅读顺序和任务说明，供 AI 索引与「复制给 AI」共用。内部链接使用相对路径。
- 一页解决一个问题。写明前提、操作、预期结果和失败时的检查方法。说明谁在发起请求，区分标准 A2A、平台授权和智能体内部决策。图示的关键结论也写进正文。
- 示例应可复现，截图使用获准公开的数据。将 PNG 放在 [docs/assets](./docs/assets)，文件名使用小写字母、数字和连字符。只发布正文引用的插图。
- 执行 `pnpm build` 与 `pnpm docs:check` 核对链接、JSON、原文和图片。启动 `pnpm dev` 后，在[文档站](http://127.0.0.1:5173/docs/)检查导航、搜索、图示和复制的命令。

## 提交与版本

从 `main` 创建聚焦一个问题的分支。提交标题沿用 `类型(范围): 变更摘要`，例如 `docs(gateway): 补充任务查询示例`。合并请求写明动机、影响范围和验证结果，界面变更附截图。权限、任务归属和凭据处理要覆盖拒绝路径。提交前检查差异，保留第三方许可，移除密钥、会话、原始报文和个人信息。

依赖变更与对应锁文件一起提交。[CI](./.github/workflows/ci.yml) 在合并请求及推送到 `main` 时运行基础检查、Connector 和 Lab 单元测试。试点部署记录确切的 Git 提交、镜像和 [Connector 分发版本](./docs/guides/connector.md)，交付说明标出配置变化与[恢复步骤](./docs/deployment/operations.md)。
