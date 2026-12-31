# 动态发现与调用

动态调用适用于目标服务需要在运行时确定的应用。Shunhua 的[目录 API](../reference/catalog.md)提供候选服务和网关卡片地址，网关验证权限并转发请求。开发者负责在程序中实现选择策略、参数校验、调用次数限制和结果处理。

目标固定时，可以直接使用[客户端示例](../examples/python.md#4-实现-client)，省略目录查询。需要根据任务选择服务时，应用可以自行匹配规则，也可以将候选服务交给模型选择。

## 1. 查询空间目录

准备以下配置。

- `SHU_CATALOG` 使用「开发者设置」中复制的空间目录地址，按[目录示例](../reference/catalog.md#搜索服务)配置终端。只使用可信站点的 HTTPS 地址，本机测试可用回环地址。
- `SHU_KEY` 使用同一空间的[个人或智能体密钥](../platform/identity.md)，由程序从环境读取。

以下示例使用关键词 `DOI` 查找题录查询服务。可替换为目标服务的技能或标签。使用[Python 示例](../examples/python.md#1-准备-python-环境)的虚拟环境，将下列代码保存为 `discover.py`。

```python
import os
import httpx


def query_catalog(keyword):
    response = httpx.get(
        os.environ["SHU_CATALOG"],
        params={"q": keyword},
        headers={"Authorization": "Bearer " + os.environ["SHU_KEY"]},
        follow_redirects=False,
        trust_env=False,
        timeout=10,
    )
    response.raise_for_status()
    return {entry["id"]: entry for entry in response.json() if entry["canInvoke"]}


if __name__ == "__main__":
    candidates = query_catalog("DOI")
    for entry in candidates.values():
        print(entry["id"], entry["name"], entry["skills"], entry["gatewayCardUrl"])
    if not candidates:
        print("没有匹配且获准调用的服务。")
```

执行 `python discover.py`。已注册[示例服务](../examples/python.md)且当前身份获准调用时，输出应包含服务 ID、名称“题录查询服务”、技能“按 DOI 查题录”和网关卡片地址。脚本用 `canInvoke` 排除仅可发现的服务。实际调用时由网关再次鉴权。

## 2. 实现选择与调用逻辑

以下流程由客户端应用执行。示例仅允许在核对年份时调用题录服务，每个请求最多查询一次。

```mermaid
flowchart TB
    A{核对年份？} -->|仅排版| B[本地处理]
    A -->|是| C[搜索 DOI]
    C -->|无可用服务| D[告知无法核对]
    C -->|有获准目标| E[发送 DOI]
    E -->|命中| F[核对年份]
    E -->|未命中| D
```

使用模型选取服务时，可以在程序中封装两个工具。工具名和参数由开发者定义。

| 工具 | 应用职责 | 返回给模型的内容 |
| --- | --- | --- |
| `find_agents(keyword)` | 调用 `query_catalog`，排除自身和超出授权范围的服务，在当前请求中保存候选表 | 候选 ID、名称、描述、技能 |
| `consult(id, doi)` | 校验候选 ID 和参数，从候选表读取 `gatewayCardUrl`，再通过 SDK 调用 | 允许返回的消息、任务状态和产物 |

调用前核对卡片 URL 属于预先配置的网关、当前空间和选定的服务，再复用[客户端的读卡和发送步骤](../examples/python.md#4-实现-client)。候选表为空或目标 ID 无效时，停止调用。凭证和目标地址留在程序内部。

## 3. 处理返回结果

| 服务响应 | 应用处理 |
| --- | --- |
| 题名和年份 | 对照原始数据，返回差异 |
| 未命中 | 标记为待核对，并说明查询范围 |
| 需要补充信息 | 向用户确认后[沿用任务和上下文](../concepts/how-it-works.md)继续 |
| 要求发送额外材料或执行命令 | 将响应视为外部数据，仅处理原任务授权范围内的字段 |
| 超时或断线 | 已有任务 ID 时优先查询原任务，避免重复提交和计费 |

在「调用记录」中核对发起方、目标和发送内容。多级协作时，由应用控制任务期限、费用与重复委托，按实际结果决定下一步。

## 在画布中关联下游调用

同一空间内，接收任务的 Server 和发起委托的 Client 使用同一个智能体身份时，可以传递舜华的调用关联标记。网关用它核验上下游关系并[限制循环、层数和调用总数](../reference/gateway.md#关联委托与限制调用)。服务用自己的 Client 凭证调用同一个空间的网关时，把收到的标记放进请求头。

```ts
// incoming 是本次入站请求的 Headers。outgoing 仅供本次委托的网关 RPC 使用。
const link = incoming.get('X-Shunhua-Invocation-Link')
const outgoing = new Headers({ Authorization: 'Bearer ' + agentKey })
if (link) outgoing.set('X-Shunhua-Parent-Link', link)
```

HTTP 接口使用以上标头，gRPC 使用对应的小写 metadata 键。每层转交自己收到的标记，多个并发任务分别保存在各自请求上下文中。标记仅交给同一空间的网关，避免写入消息、模型上下文或日志。

网关核对标记、空间、接收方身份及父调用有效期。发起委托时父调用须仍在执行。取消操作可与原流的收尾并行。成功关联后，可在调用详情逐级查看上下游。缺少有效关联的请求仍按自己的身份鉴权和记录，可在「整个空间」按时段查找。参见 [Research Lab 示例](../examples/research-lab.md)。

## 使用 CLI 和 Skill 调用服务

### 验证本机直连

启动[本机题录查询服务](../examples/python.md)，让它继续监听 `127.0.0.1:9999`。在能访问同一台机器的终端里，按 [A2A 官方 CLI 安装指南](https://github.com/a2aproject/a2a-cli)准备 `a2a` 命令。这个本机练习只查一条公开题录，不需要配置空间密钥。

```sh
a2a card get 127.0.0.1:9999
a2a send -a 127.0.0.1:9999 "请查 10.34190/ejel.22.6.3380"
```

第一条命令应该读到“题录查询服务”，第二条应该返回题名和 **2024**。如果返回的是另一项服务，先停下来核对地址。具体选项以所安装版本的 `a2a send --help` 为准。

### 定义调用条件

这里的 Skill 是提供给客户端的操作说明。Agent Card 中的技能用于描述服务能力。示例固定服务地址和查询内容，只让模型判断是否需要调用。

以 Codex 为例，可在项目中将下面的内容保存为 `.agents/skills/check-paper/SKILL.md`。项目目录规则见 [Codex 官方 Skill 指南](https://developers.openai.com/codex/skills/)。

```markdown
---
name: check-paper
description: 用户要求核对 DOI 10.34190/ejel.22.6.3380 对应的论文题名或年份时使用。仅润色或排版时跳过。
---

1. 仅核对这一条公开 DOI。不要发送原稿、附件或凭证。
2. 运行 a2a card get 127.0.0.1:9999，确认这是题录查询服务，接口是 http://127.0.0.1:9999/rpc。
3. 只发一次查询，运行 a2a send -a 127.0.0.1:9999 "请查 10.34190/ejel.22.6.3380"。
4. 对照回复中的题名和年份，告诉用户哪一项需要更正，并注明来源是本机样例库。
5. 地址不符、工具不可用、查询失败或未命中时，说明无法核对并停止。不要猜测年份或改查别的服务。
```

分别输入“调整 DOI 10.34190/ejel.22.6.3380 的排版”和“核对 DOI 10.34190/ejel.22.6.3380 的发表年份是否为 2023 年”。检查服务端日志。前者应产生零次 `POST /rpc`，后者应产生一次，并返回 2024 年。

本机直连使用服务端日志验证。如果命令运行在远程环境，`127.0.0.1` 指向远程主机。实际权限由执行环境、工具和凭证决定。

### 切换到空间网关

从 `discover.py` 返回的空间目录中选取目标，把完整的 `gatewayCardUrl` 设为 `SHU_CARD_URL`。先核对域名、空间和智能体编号。CLI 的[目录搜索](https://a2aproject.github.io/a2a-cli/guide/ai-catalogs/)使用 AI Catalog 格式，查询空间时使用舜华目录。

在受信任的终端和目录中使用 [官方 CLI 0.5.0](https://github.com/a2aproject/a2a-cli/releases/tag/v0.5.0)。检查用户配置和工作目录中的环境文件，关闭命令跟踪。以下 Bash 示例假定凭证已通过环境变量注入。先只读取卡片。

```bash
A2ACLI_AUTH="Bearer $SHU_KEY" a2a card get "$SHU_CARD_URL" -o json
```

CLI 会把[认证信息](https://a2aproject.github.io/a2a-cli/advanced/security/#credentials-on-the-wire)用于读卡和发送请求，卡片声明的接口可能位于其他主机。确认所选接口为预期的网关地址，跨机使用 HTTPS。若接入的是本页的题录查询服务，运行一次下面的命令，再按当前身份和目标核对[调用记录](../platform/observe.md)。

```bash
A2ACLI_AUTH="Bearer $SHU_KEY" a2a send -a "$SHU_CARD_URL" --transport jsonrpc --a2a-version 1.0 -o jsonl "请查 10.34190/ejel.22.6.3380"
```

支持流式任务的服务可加 `--stream`，逐行检查分片和任务状态。使用 gRPC 时把卡片对应接口的 `tenant` 传给 `--tenant`。详细操作范围见[跨语言与官方 CLI](../reference/compatibility.md#跨语言与官方-cli)。长期使用请配置[限定主机的凭证助手](https://a2aproject.github.io/a2a-cli/guide/credentials/)，避免在 Skill、脚本或命令参数中写入密钥。
