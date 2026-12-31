# Python 题录查询助手

使用 [A2A 官方 Python SDK](https://github.com/a2aproject/a2a-python) 将一个已有的文本查询函数封装成 A2A 服务。完成后，可以在本机读取 Agent Card，并通过 JSON-RPC 发送消息。

示例服务根据 [DOI](https://doi.org/10.34190/ejel.22.6.3380) 返回题名和年份。样例数据来自[期刊页面](https://academic-publishing.org/index.php/ejel/article/view/3380)，运行时只查询一条固定记录。无需 Shunhua 账号、数据库或模型密钥。

在第一个终端运行 `server.py`，在第二个终端运行 `client.py`。先在本机直连，再用同一个 Client [对照直连和网关调用](#对照直连和网关调用)。如果只想调用空间里已有的服务，完成环境准备后跳到[实现 Client](#4-实现-client)。

## 1. 准备 Python 环境

示例使用 Python 3.13、SDK 1.4.1 和 A2A 1.0。创建独立的虚拟环境。如果系统默认命令是 `python3`，使用 `python3 -m venv .venv`。

```sh
mkdir paper-demo
cd paper-demo
python -m venv .venv
```

根据系统选择一条命令激活环境。之后的命令都在 `paper-demo` 目录里执行。

| 终端 | 激活命令 |
| --- | --- |
| Windows PowerShell | `.\.venv\Scripts\Activate.ps1` |
| macOS 或 Linux 的 Bash、Zsh | `source .venv/bin/activate` |

安装 SDK 的 HTTP 服务组件和 Uvicorn。

```sh
python -m pip install "a2a-sdk[http-server]==1.4.1" uvicorn
```

## 2. 实现 Server

将以下代码以 UTF-8 编码保存为 `server.py`。

```python
from starlette.applications import Starlette

from a2a.helpers import new_text_message
from a2a.server.agent_execution import AgentExecutor
from a2a.server.request_handlers import DefaultRequestHandler
from a2a.server.routes import create_agent_card_routes, create_jsonrpc_routes
from a2a.server.tasks import InMemoryTaskStore
from a2a.types import AgentCapabilities, AgentCard, AgentInterface, AgentSkill


def lookup(question):
    if "10.34190/ejel.22.6.3380" in question.lower():
        return (
            "Using ChatGPT in Teaching Computer Programming and "
            "Studying its Impact on Students Performance (2024)"
        )
    return "样例库里没有这条记录。请试试 10.34190/ejel.22.6.3380。"


class PaperExecutor(AgentExecutor):
    async def execute(self, context, event_queue):
        answer = lookup(context.get_user_input())
        reply = new_text_message(answer, context_id=context.context_id)
        await event_queue.enqueue_event(reply)

    async def cancel(self, context, event_queue):
        # 本例直接回复消息，没有可取消的后台任务。
        raise NotImplementedError


card = AgentCard(
    name="题录查询服务",
    description="按 DOI 查询本地样例的题名和年份。",
    version="1.0.0",
    supported_interfaces=[
        AgentInterface(
            url="http://127.0.0.1:9999/rpc",
            protocol_binding="JSONRPC",
            protocol_version="1.0",
        )
    ],
    capabilities=AgentCapabilities(),
    default_input_modes=["text/plain"],
    default_output_modes=["text/plain"],
    skills=[
        AgentSkill(
            id="lookup",
            name="按 DOI 查题录",
            description="发送含 DOI 的文本，返回题名和年份。",
            tags=["论文", "DOI"],
            examples=["请查 10.34190/ejel.22.6.3380"],
        )
    ],
)

handler = DefaultRequestHandler(
    agent_executor=PaperExecutor(), task_store=InMemoryTaskStore(), agent_card=card
)
app = Starlette(routes=[
    *create_agent_card_routes(card),
    *create_jsonrpc_routes(handler, rpc_url="/rpc"),
])
```

| 组件 | 职责 |
| --- | --- |
| `AgentCard` | 声明服务名称、技能、输入输出格式和接口地址 |
| `DefaultRequestHandler` | 解析 A2A 请求，调用 `PaperExecutor` |
| `PaperExecutor.execute` | 读取请求文本，将 `lookup` 返回的查询结果封装为 [Message](../concepts/how-it-works.md) |

此服务直接回复消息，客户端可以在同一次请求中读取结果。

## 3. 启动并验证卡片

```sh
python -m uvicorn server:app --host 127.0.0.1 --port 9999
```

保持服务运行，访问[本机 Agent Card](http://127.0.0.1:9999/.well-known/agent-card.json)。检查返回的 JSON。

- `name` 为“题录查询服务”。
- `skills` 包含“按 DOI 查题录”。
- `supportedInterfaces` 指向 `http://127.0.0.1:9999/rpc`，协议版本为 `1.0`，通信方式为 `JSONRPC`。

保持这个终端运行。卡片能打开说明地址可达，下一步用 Client 验证实际调用。

## 4. 实现 Client

已启动本机服务时，另开终端进入同一 `paper-demo` 目录，重新激活虚拟环境。Windows PowerShell 使用 `.\.venv\Scripts\Activate.ps1`，macOS 和 Linux 使用 `source .venv/bin/activate`。

将以下代码保存为 `client.py`。`create_client` 读取卡片，`new_text_message` 构造消息，`send_message` 发起请求。

```python
import asyncio
import os
import re
import sys
from getpass import getpass

import httpx
from a2a.client import ClientConfig, create_client
from a2a.helpers import get_artifact_text, get_message_text, new_text_message
from a2a.types import Role, SendMessageRequest, TaskState

QUESTION = "请查找 DOI 为 10.34190/ejel.22.6.3380 的论文，只返回英文题名和发表年份。查不到请说明。"
CARD_PATH = ".well-known/agent-card.json"


async def ask(base, question, key=None):
    # 空间密钥只发到刚才确认的网关卡片和调用地址。
    async def authorize(request):
        if key:
            if str(request.url) not in (base + CARD_PATH, base):
                raise ValueError("卡片声明的接口与网关地址不符，已停止发送。")
            request.headers["Authorization"] = f"Bearer {key}"

    async with httpx.AsyncClient(
        event_hooks={"request": [authorize]}, timeout=60, trust_env=False, follow_redirects=False
    ) as http:
        config = ClientConfig(httpx_client=http, streaming=False)
        client = await create_client(agent=base, client_config=config)
        message = new_text_message(question, role=Role.ROLE_USER)
        async for result in client.send_message(SendMessageRequest(message=message)):
            if result.HasField("message"):
                print(get_message_text(result.message))
            elif result.HasField("task"):
                task = result.task
                print("任务", task.id, TaskState.Name(task.status.state))
                print(get_message_text(task.status.message))
                for artifact in task.artifacts:
                    print(get_artifact_text(artifact))


if __name__ == "__main__":
    if "--gateway" in sys.argv:
        url = httpx.URL(input("空间网关卡片地址：").strip())
        path = r"/spaces/[\w-]+/agents/[\w-]+/\.well-known/agent-card\.json"
        if (not url.host or url.userinfo or url.query or url.fragment
                or not re.fullmatch(path, url.path)):
            raise SystemExit("请从智能体详情复制完整的空间网关卡片地址。")
        local = url.scheme == "http" and url.host in ("127.0.0.1", "localhost", "::1")
        if url.scheme != "https" and not local:
            raise SystemExit("远程网关请使用 HTTPS。")
        base = str(url).removesuffix(CARD_PATH)
        key = os.getenv("SHU_KEY") or getpass("空间密钥（输入时隐藏）：")
        if not key:
            raise SystemExit("请输入调用方密钥。")
        question = input("消息内容：").strip()
        asyncio.run(ask(base, question, key))
    else:
        asyncio.run(ask("http://127.0.0.1:9999/", QUESTION))
```

示例通过 [HTTPX](https://www.python-httpx.org/environment_variables/) 直接连接已核对的地址。需要企业代理或私有根证书时，在客户端显式配置，保留证书验证。

客户端设置 `streaming=False`，通过 SDK 的异步迭代接口读取普通响应。对直接回复的消息，脚本打印文本。对任务，脚本打印任务 ID、状态、状态消息和已有的文本产物。更多任务操作见[网关接口参考](../reference/gateway.md)。

只使用网关时，准备好目标的网关卡片地址和调用方密钥，直接[通过网关调用](#通过网关调用)。

## 5. 本机直连验证

已启动题录查询服务时，执行以下命令。

```sh
python client.py
```

预期输出如下。

```text
Using ChatGPT in Teaching Computer Programming and Studying its Impact on Students Performance (2024)
```

服务端日志应包含以下两个请求。直连流量不会出现在舜华的调用拓扑中。

| 请求 | 作用 |
| --- | --- |
| `GET /.well-known/agent-card.json` | 读取卡片，获取服务声明的接口地址 |
| `POST /rpc` | 发送 `SendMessage` 并接收响应 |

## 对照直连和网关调用

用同一个客户端向同一个服务查询 `10.34190/ejel.22.6.3380`，观察两次调用在空间中的区别。

### 发布到空间

本例监听本机回环地址，允许匿名调用。请使用可共享的测试数据，选择一条路径。

- **在工作站上演示**。按 [Connector 指南](../guides/connector.md)登录后运行 `shunhua connect http://127.0.0.1:9999`，保持服务和连接都在线。
- **由网关直接访问**。确保网关能访问卡片和 RPC 地址，调整 `uvicorn` 监听地址、卡片中的 `url` 及服务端访问控制。跨主机或容器时，`127.0.0.1` 指向网关自己。按需[放行完整内网地址](../deployment/network.md#放行内网服务)，再[注册服务](../platform/register.md)。

### 通过网关调用

1. 在「智能体」中搜索 `DOI`，复制「题录查询服务」的「空间网关卡片地址」。也可选择已获准调用、能处理普通文本消息的其他服务，按它的技能准备测试消息。
2. 在同一空间的「开发者设置 → 个人 API Key」中创建或复制密钥。独立智能体可使用[智能体密钥](../guides/connect-client.md)。
3. 执行以下命令，按提示输入卡片地址、密钥和消息。输入密钥时省略 `Bearer` 前缀。若已设置环境变量 `SHU_KEY`，脚本将直接使用它。 测试题录服务时输入 `请查 10.34190/ejel.22.6.3380`。

```sh
python client.py --gateway
```

> 只使用从可信 Shunhua 站点复制的卡片地址，远程连接使用 HTTPS。获授权的空间成员可以查看请求和响应，目标服务可能产生模型费用。请使用可共享的测试消息，避免将凭证放入源码、消息或提示词。

若卡片路径为 `/spaces/abc/agents/xyz/.well-known/agent-card.json`，则对应的调用路径为 `/spaces/abc/agents/xyz/`。`authorize` 只允许这两个网关地址接收密钥。

### 核对调用拓扑

两次查询应返回相同的题名和年份。直连请求只出现在服务端日志中。通过网关调用后，「调用记录」应新增一次查询。点击它的**开始时间**，选择「在调用拓扑中定位」。

下图使用「资料助手」的智能体密钥，箭头从它指向「题录查询服务」。使用个人密钥时，发起方应为当前用户。获授权的成员可以在右侧核对请求与响应。

![资料助手通过网关查询题录，调用拓扑显示两个节点、一条连线和一次调用](../assets/python-call.png)

## 换成自己的业务

将 `QUESTION` 中 DOI 的末尾改为 `3381` 再次运行，应收到“样例库里没有这条记录”。该响应说明 A2A 调用成功，业务查询未命中。

将 `lookup` 换成实际业务函数。异步函数在 `execute` 中用 `await` 调用。同步更新 Agent Card 的技能、输入输出格式和示例。长任务或需要补充输入的服务，请按[任务和产物](../concepts/how-it-works.md)设计返回结果。

## 故障排查

连接失败时，检查服务进程和端口占用。修改端口后，同步更新启动命令、卡片中的接口地址和客户端配置。测试结束后在服务终端按 `Ctrl+C` 停止。

| 现象 | 检查项 |
| --- | --- |
| 本机连接失败 | 服务进程、端口、卡片及客户端配置的地址 |
| 读卡片时无权访问 | 卡片与密钥是否属于同一空间，环境中是否设置了其他 `SHU_KEY` |
| 卡片可读，消息发送失败 | 打开「调用记录」核对错误信息，检查上游接口与授权 |
| 收到 `TASK_STATE_INPUT_REQUIRED` | 脚本只发送一轮消息。继续任务需要[沿用原任务和上下文](../concepts/how-it-works.md) |

[为已有智能体适配 A2A](../guides/adapt.md) · [动态发现与调用](../guides/autonomous-agent.md)
