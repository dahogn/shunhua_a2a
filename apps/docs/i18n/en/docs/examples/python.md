# Python paper lookup assistant

Use the [official A2A Python SDK](https://github.com/a2aproject/a2a-python) to wrap an existing text lookup function as an A2A service. You’ll read its Agent Card locally and send a message over JSON-RPC.

This example returns a title and publication year for a [DOI](https://doi.org/10.34190/ejel.22.6.3380). It uses one fixed record from the [journal’s website](https://academic-publishing.org/index.php/ejel/article/view/3380). You can run it without a Shunhua account, database or model key.

Run `server.py` in one terminal and `client.py` in another. Start with a local call, then [compare direct and gateway calls](#compare-direct-and-gateway-calls) using the same client. To call an existing service in your space, set up Python and skip to [the client](#4-implement-the-client).

## 1. Set up Python

The example uses Python 3.13, SDK 1.4.1 and A2A 1.0. Create a virtual environment. If your Python command is `python3`, use `python3 -m venv .venv`.

```sh
mkdir paper-demo
cd paper-demo
python -m venv .venv
```

Activate the environment with the command for your shell. Run the remaining commands in `paper-demo`.

| Shell | Activation command |
| --- | --- |
| Windows PowerShell | `.\.venv\Scripts\Activate.ps1` |
| Bash or Zsh on macOS or Linux | `source .venv/bin/activate` |

Install Uvicorn and the SDK’s HTTP server components.

```sh
python -m pip install "a2a-sdk[http-server]==1.4.1" uvicorn
```

## 2. Implement the server

Save the following code as `server.py` in UTF-8.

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
    return "No record in the sample dataset. Try 10.34190/ejel.22.6.3380."


class PaperExecutor(AgentExecutor):
    async def execute(self, context, event_queue):
        answer = lookup(context.get_user_input())
        reply = new_text_message(answer, context_id=context.context_id)
        await event_queue.enqueue_event(reply)

    async def cancel(self, context, event_queue):
        # This direct reply has no background task to cancel.
        raise NotImplementedError


card = AgentCard(
    name="Paper lookup",
    description="Look up the title and year of a DOI in a local sample dataset.",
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
            name="Look up a paper by DOI",
            description="Send text containing a DOI to get the title and publication year.",
            tags=["paper", "DOI"],
            examples=["Look up 10.34190/ejel.22.6.3380"],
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

| Component | Responsibility |
| --- | --- |
| `AgentCard` | Declares the service name, skills, input and output formats, and endpoint |
| `DefaultRequestHandler` | Parses A2A requests and calls `PaperExecutor` |
| `PaperExecutor.execute` | Reads the request text and wraps the result of `lookup` in a [Message](../concepts/how-it-works.md) |

The service sends a direct message, so the client receives the result in the same request.

## 3. Start the server and check its card

```sh
python -m uvicorn server:app --host 127.0.0.1 --port 9999
```

Leave the service running and open the [local Agent Card](http://127.0.0.1:9999/.well-known/agent-card.json). Check the JSON.

- `name` is `Paper lookup`.
- `skills` includes `Look up a paper by DOI`.
- `supportedInterfaces` points to `http://127.0.0.1:9999/rpc` with protocol version `1.0` and binding `JSONRPC`.

Leave this terminal running. Reading the card confirms that its URL is reachable. Use the client below to test the service endpoint.

## 4. Implement the client

If your local server is already running, open a second terminal in the same `paper-demo` directory. Reactivate the environment with `.\.venv\Scripts\Activate.ps1` in Windows PowerShell or `source .venv/bin/activate` on macOS and Linux.

Save the code as `client.py`. The SDK reads the card with `create_client`, builds a message with `new_text_message` and sends it with `send_message`.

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

QUESTION = "Look up DOI 10.34190/ejel.22.6.3380. Return only the English title and year, or report a miss."
CARD_PATH = ".well-known/agent-card.json"


async def ask(base, question, key=None):
    # Send the key only to the verified gateway card and call URLs.
    async def authorize(request):
        if key:
            if str(request.url) not in (base + CARD_PATH, base):
                raise ValueError("The card endpoint does not match the gateway URL. Request stopped.")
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
                print("Task", task.id, TaskState.Name(task.status.state))
                print(get_message_text(task.status.message))
                for artifact in task.artifacts:
                    print(get_artifact_text(artifact))


if __name__ == "__main__":
    if "--gateway" in sys.argv:
        url = httpx.URL(input("Space gateway card URL: ").strip())
        path = r"/spaces/[\w-]+/agents/[\w-]+/\.well-known/agent-card\.json"
        if (not url.host or url.userinfo or url.query or url.fragment
                or not re.fullmatch(path, url.path)):
            raise SystemExit("Copy the complete space gateway card URL from the agent details.")
        local = url.scheme == "http" and url.host in ("127.0.0.1", "localhost", "::1")
        if url.scheme != "https" and not local:
            raise SystemExit("Use HTTPS for a remote gateway.")
        base = str(url).removesuffix(CARD_PATH)
        key = os.getenv("SHU_KEY") or getpass("Space key (hidden): ")
        if not key:
            raise SystemExit("Enter the caller key.")
        question = input("Message: ").strip()
        asyncio.run(ask(base, question, key))
    else:
        asyncio.run(ask("http://127.0.0.1:9999/", QUESTION))
```

The example uses [HTTPX](https://www.python-httpx.org/environment_variables/) to connect directly to the verified URLs. If you need a corporate proxy or a private root certificate, configure it explicitly in the client and keep certificate verification enabled.

With `streaming=False`, the SDK’s asynchronous iterator reads a non-streaming response. For a direct reply, the script prints the message text. For a task, it prints the ID, state, status message and any available text artifacts. See the [gateway reference](../reference/gateway.md) for additional task operations.

If you only need a gateway call, get the target gateway card URL and a caller key, then [call through the gateway](#call-through-the-gateway).

## 5. Test a direct local call

With the Paper lookup service running, execute the following command.

```sh
python client.py
```

Check that the output matches this title and year.

```text
Using ChatGPT in Teaching Computer Programming and Studying its Impact on Students Performance (2024)
```

Check the server logs for both requests below. A direct call bypasses Shunhua and will not appear in Call topology.

| Request | Purpose |
| --- | --- |
| `GET /.well-known/agent-card.json` | Read the card to get the declared endpoint |
| `POST /rpc` | Send `SendMessage` and receive the response |

## Compare direct and gateway calls

Use the same client and server to look up `10.34190/ejel.22.6.3380` twice and compare what appears in your space.

### Publish to a space

This server listens on loopback and accepts anonymous calls. Use test data that you can share and choose a connection method.

- **Workstation demo.** Follow the [Connector guide](../guides/connector.md) to sign in, then run `shunhua connect http://127.0.0.1:9999`. Keep the server and connection running.
- **Direct access from the gateway.** Make sure the gateway can reach both the card and RPC endpoint. Adjust the Uvicorn listen address, the card’s `url` and server-side access controls. Across hosts or containers, `127.0.0.1` refers to the gateway’s own environment. [Allow the full internal URLs](../deployment/network.md#allow-internal-services) as needed, then [register the service](../platform/register.md).

### Call through the gateway

1. Under **Agents**, search for `DOI` and copy the **Space gateway card URL** for Paper lookup. You can also pick another authorized service that accepts text and use a test message suited to its skills.
2. In the same space, go to **Developer settings → Personal API key** and create or copy a key. An independent agent can use an [agent key](../guides/connect-client.md).
3. Run the command below. Enter the card URL, key and message when prompted. Omit the `Bearer` prefix. If `SHU_KEY` is set, the script uses its value automatically. For Paper lookup, enter `Look up 10.34190/ejel.22.6.3380`.

```sh
python client.py --gateway
```

> Only copy card URLs from a trusted Shunhua site. Use HTTPS for remote connections. Authorized space members can see requests and responses, and the service may incur model charges. Use test messages you can share. Keep credentials out of source code, messages and prompts.

For a card at `/spaces/abc/agents/xyz/.well-known/agent-card.json`, the corresponding call path is `/spaces/abc/agents/xyz/`. The `authorize` function sends the key only to these two gateway URLs.

### Check the call topology

Expect the same title and year from both calls. The direct call appears in the service log. The gateway call adds one entry to **Call history**. Click its **start time**, then **Show in call topology**.

The example uses the Reference assistant’s agent key. The arrow points from Reference assistant to Paper lookup. With a personal key, expect your user account as the caller. Authorized members can check the request and response on the right.

![Call topology shows two nodes, one edge and one call from Reference assistant to Paper lookup through the gateway](../assets/python-call.png)

## Use your own application logic

Change the end of the DOI in `QUESTION` to `3381` and run the client again. Expect “No record in the sample dataset.” The A2A call succeeded and the lookup found no matching record.

Replace `lookup` with your own function. For asynchronous functions, use `await` in `execute`. Update the card’s skills, input and output formats, and examples to match. For long-running work or further user input, see [Tasks and artifacts](../concepts/how-it-works.md).

## Troubleshooting

If the connection fails, check the process and port. When changing ports, update the start command, the endpoint in the card and the client configuration together. Press `Ctrl+C` in the server terminal when you finish testing.

| Symptom | What to check |
| --- | --- |
| The local connection fails | Server process, port, and addresses in the card and client |
| Reading the card returns an authorization error | Confirm that the card and key belong to the same space and check for a different `SHU_KEY` in your environment |
| The card loads but sending a message fails | Review errors in **Call history** and check the upstream endpoint and authorization |
| The result includes `TASK_STATE_INPUT_REQUIRED` | This script sends a single message. [Reuse the task and context](../concepts/how-it-works.md) to continue |

[Adapt an existing agent to A2A](../guides/adapt.md) · [Dynamic discovery and calls](../guides/autonomous-agent.md)
