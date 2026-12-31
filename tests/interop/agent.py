"""Python SDK 互操作服务。仅用于隔离的本地验收，固定结果，无模型调用。"""

import os
import re

import httpx
import uvicorn
from a2a.client import ClientConfig, create_client
from a2a.helpers import get_artifact_text, new_task, new_text_message
from a2a.server.agent_execution import AgentExecutor
from a2a.server.request_handlers import DefaultRequestHandler
from a2a.server.routes import create_agent_card_routes, create_jsonrpc_routes
from a2a.server.tasks import InMemoryTaskStore, TaskUpdater
from a2a.types import (
    AgentCapabilities,
    AgentCard,
    AgentInterface,
    AgentSkill,
    Part,
    Role,
    SendMessageRequest,
    TaskState,
)
from starlette.applications import Starlette
from starlette.datastructures import Headers
from starlette.responses import Response

target = os.environ["SHU_TARGET"]
key = os.environ["SHU_KEY"]
token = os.environ["SHU_INBOUND_TOKEN"]
if not re.fullmatch(r"http://127\.0\.0\.1:3402/spaces/[\w-]+/agents/[\w-]+/", target):
    raise ValueError("网关地址与测试部署不符")
if not key.startswith("shu_agent_") or not token or token == key:
    raise ValueError("需要独立的智能体和服务凭证")


async def delegate(headers):
    # 按方法和完整地址限制接收方。只有本次业务请求能携带入站关联。
    async def authorize(request):
        if request.method == "POST" and str(request.url) == target:
            request.headers["traceparent"] = headers["traceparent"]
            request.headers["X-Shunhua-Parent-Link"] = headers["x-shunhua-invocation-link"]
        elif request.method != "GET" or str(request.url) != target + ".well-known/agent-card.json":
            raise ValueError("卡片声明的接口与测试部署不符")
        request.headers["Authorization"] = "Bearer " + key

    async with httpx.AsyncClient(
        trust_env=False, follow_redirects=False, timeout=15, event_hooks={"request": [authorize]}
    ) as http:
        client = await create_client(target, ClientConfig(httpx_client=http, streaming=True))
        message = new_text_message("生成样例产物", role=Role.ROLE_USER)
        chunks = []
        completed = False
        async for event in client.send_message(SendMessageRequest(message=message)):
            if completed:
                raise ValueError("下游完成后仍返回数据")
            if event.HasField("artifact_update"):
                part = event.artifact_update
                if len(chunks) >= 2 or part.artifact.artifact_id != "output":
                    raise ValueError("下游返回了额外的产物")
                chunks.append((get_artifact_text(part.artifact), part.append, part.last_chunk))
            if event.HasField("status_update"):
                completed = event.status_update.status.state == TaskState.TASK_STATE_COMPLETED
        if not completed or chunks != [("舜", False, False), ("华", True, True)]:
            raise ValueError("下游未按序返回两段产物并完成任务")
        return "已核对 " + "".join(text for text, *_ in chunks)


class Executor(AgentExecutor):
    async def execute(self, context, event_queue):
        text = context.get_user_input()
        tid, cid = context.task_id, context.context_id
        update = TaskUpdater(event_queue, tid, cid)
        if text == "answer" and context.current_task:
            await update.complete()
        elif text in {"start", "stream"} or context.message.message_id == "stream":
            await event_queue.enqueue_event(new_task(tid, cid, TaskState.TASK_STATE_WORKING))
            if text == "start":
                await update.requires_input(new_text_message("answer", context_id=cid, task_id=tid))
                return
            for char in "舜华":
                await update.add_artifact(
                    [Part(text=char)],
                    artifact_id="output",
                    append=char == "华",
                    last_chunk=char == "华",
                )
            await update.complete()
        else:
            if text == "delegate":
                reply = await delegate(context.call_context.state["headers"])
            else:
                reply = "Python 应答" if text == "echo" else "未知指令"
            await event_queue.enqueue_event(new_text_message(reply, context_id=cid))

    async def cancel(self, context, event_queue):
        await TaskUpdater(event_queue, context.task_id, context.context_id).cancel()


card = AgentCard(
    name="Python 核对",
    description="返回确定性分片、等待补充输入或委托本机服务。",
    version="1.0.0",
    supported_interfaces=[
        AgentInterface(
            url="http://127.0.0.1:5253/rpc", protocol_binding="JSONRPC", protocol_version="1.0"
        )
    ],
    capabilities=AgentCapabilities(streaming=True),
    default_input_modes=["text/plain"],
    default_output_modes=["text/plain"],
    skills=[AgentSkill(id="sample", name="核对", description="核对样例", tags=["test"])],
    security_schemes={"Bearer": {"http_auth_security_scheme": {"scheme": "bearer"}}},
    security_requirements=[{"schemes": {"Bearer": {"list": []}}}],
)
handler = DefaultRequestHandler(
    agent_executor=Executor(), task_store=InMemoryTaskStore(), agent_card=card
)
service = Starlette(
    routes=[*create_agent_card_routes(card), *create_jsonrpc_routes(handler, rpc_url="/rpc")]
)


async def app(scope, receive, send):
    if scope["type"] == "http" and scope["path"] == "/rpc":
        if scope["method"] == "OPTIONS":
            return await Response(status_code=204)(scope, receive, send)
        headers = Headers(scope=scope)
        if "cookie" in headers or headers.getlist("authorization") != ["Bearer " + token]:
            return await Response(status_code=401)(scope, receive, send)
    await service(scope, receive, send)


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=5253, access_log=False, proxy_headers=False)
