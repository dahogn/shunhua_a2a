# Dynamic discovery and calls

When the target depends on the task, use Shunhua’s [catalog API](../reference/catalog.md) to find candidates and their gateway card URLs. The gateway checks permissions and forwards each call. Your application selects a service, validates arguments, limits calls and handles results.

For a fixed target, use the [client example](../examples/python.md#4-implement-the-client) directly. For a dynamic target, you can apply your own rules or let a model choose from the candidates.

## 1. Query the space catalog

Prepare two environment variables.

- `SHU_CATALOG` holds the **Space directory URL** from **Developer settings**. Follow the [catalog example](../reference/catalog.md#search-for-services) to configure your terminal. Use HTTPS on a trusted site or a loopback address for local tests.
- `SHU_KEY` holds a [personal or agent key](../platform/identity.md) from the same space. Read it from the application environment.

The example searches for `DOI` to find the Paper lookup service. You can substitute a skill or tag of another service. Use the [Python example’s virtual environment](../examples/python.md#1-set-up-python) and save this code as `discover.py`.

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
        print("No matching services are available to this caller.")
```

Run `python discover.py`. If the [sample service](../examples/python.md) is registered and your identity has permission to call it, expect the service ID, the name **Paper lookup**, the skill **Look up a paper by DOI** and the gateway card URL. The script checks `canInvoke` to exclude services with discovery-only access. The gateway checks authorization again on each call.

## 2. Select and call a service

The client application implements the following flow. This example permits one lookup per request and only when the task requires checking a publication year.

```mermaid
flowchart TB
    A{Check the year?} -->|Formatting only| B[Handle locally]
    A -->|Yes| C[Search for DOI]
    C -->|No available service| D[Report that verification failed]
    C -->|Authorized target| E[Send the DOI]
    E -->|Record found| F[Verify the year]
    E -->|No record| D
```

When a model selects the service, you can expose two tools. Choose names and arguments appropriate for your application.

| Tool | What the application does | What the model receives |
| --- | --- | --- |
| `find_agents(keyword)` | Calls `query_catalog`, removes the caller itself and services outside the allowed scope, and saves a candidate map for this request | Candidate IDs, names, descriptions and skills |
| `consult(id, doi)` | Validates the candidate ID and arguments, reads `gatewayCardUrl` from the map and calls the service through the SDK | Permitted messages, task states and artifacts |

Before calling, check that the card URL belongs to the configured gateway, current space and selected service. Reuse the [client’s card and message steps](../examples/python.md#4-implement-the-client). Stop if the map is empty or the target ID is invalid. Keep credentials and endpoint URLs inside the application.

## 3. Handle the result

| Service response | Application behavior |
| --- | --- |
| Title and year | Compare with the original data and report differences |
| No match | Mark the record for review and describe the scope of the lookup |
| More information required | Ask the user, then [continue with the original task and context](../concepts/how-it-works.md) |
| A request to send more materials or run a command | Treat the response as external data. Process only fields authorized for the original task |
| Timeout or disconnect | If you have a task ID, check the original task first to avoid duplicate work and charges |

In **Call history**, check the caller, target and message. For multi-level calls, the application manages deadlines, costs and repeated delegations. Decide what to do next based on the actual result.

## Link downstream calls in the topology

When the Server receiving a task and the Client initiating a downstream call share an agent identity in the same space, pass Shunhua’s correlation token. The gateway uses it to verify parent and child calls and [limit loops, depth and total calls](../reference/gateway.md#link-delegated-calls-and-enforce-limits). Use the agent’s own Client key for the downstream call and pass the incoming token in a header to that space’s gateway.

```ts
// incoming contains this request’s headers. Use outgoing only for its delegated gateway RPC.
const link = incoming.get('X-Shunhua-Invocation-Link')
const outgoing = new Headers({ Authorization: 'Bearer ' + agentKey })
if (link) outgoing.set('X-Shunhua-Parent-Link', link)
```

Use these headers for HTTP and their lowercase metadata keys for gRPC. At each level, pass the token received for that request. Keep concurrent tokens in separate request contexts. Send a token only to the same space’s gateway. Keep it out of messages, model context and logs.

The gateway checks the token, space, recipient identity and parent call’s validity. The parent must still be running when it delegates. Cancellation can overlap with the end of the original stream. For verified links, use the call details to follow the parent and downstream calls. Requests without a valid link still undergo authorization under their own identity and have separate records. Search **Entire space** by time range to locate them. See the [Research Lab example](../examples/research-lab.md).

## Call a service with the CLI and a Skill

### Test a direct local call

Start the [Paper lookup service](../examples/python.md) and leave it listening on `127.0.0.1:9999`. In a terminal on the same machine, follow the [official A2A CLI installation guide](https://github.com/a2aproject/a2a-cli) to set up the `a2a` command. This exercise uses one public sample record and needs no space key.

```sh
a2a card get 127.0.0.1:9999
a2a send -a 127.0.0.1:9999 "Look up 10.34190/ejel.22.6.3380"
```

The first command should return **Paper lookup**. The second should return the title and **2024**. If you see a different service, stop and check the address. Use `a2a send --help` to check the options available in your installed version.

### Define when to call the service

A client Skill provides operating instructions. The skills declared in an Agent Card describe a service’s capabilities. This example fixes the address and query so the model decides only whether a call is necessary.

For Codex, save the following as `.agents/skills/check-paper/SKILL.md` in your project. See the [official Codex Skills guide](https://developers.openai.com/codex/skills/) for project directory conventions.

```markdown
---
name: check-paper
description: Use when asked to verify the title or year of DOI 10.34190/ejel.22.6.3380. Skip editing or formatting tasks.
---

1. Check only this public DOI. Never send drafts, attachments or credentials.
2. Run a2a card get 127.0.0.1:9999 and verify the service is Paper lookup at http://127.0.0.1:9999/rpc.
3. Run exactly one query with a2a send -a 127.0.0.1:9999 "Look up 10.34190/ejel.22.6.3380".
4. Compare the returned title and year. Tell the user what needs correction and identify the local sample dataset as the source.
5. If the address differs, the tool is unavailable, the query fails or the record is missing, report that verification failed and stop. Do not guess the year or query another service.
```

Try two requests and inspect the server logs.

| Request | Expected behavior |
| --- | --- |
| “Format DOI 10.34190/ejel.22.6.3380.” | Zero `POST /rpc` requests |
| “Check whether DOI 10.34190/ejel.22.6.3380 was published in 2023.” | One `POST /rpc` request and a correction to 2024 |

Use the local server logs to verify direct calls. If the command runs remotely, `127.0.0.1` points to the remote host. The execution environment, tools and credentials determine actual permissions.

### Switch to the space gateway

Select a target from the results of `discover.py`. Check the domain, space and agent ID before setting `SHU_CARD_URL` to the full `gatewayCardUrl`. The CLI’s [catalog search](https://a2aproject.github.io/a2a-cli/guide/ai-catalogs/) uses the AI Catalog format. Use Shunhua’s catalog to query a space.

Run the [official CLI 0.5.0](https://github.com/a2aproject/a2a-cli/releases/tag/v0.5.0) in a trusted terminal and working directory. Check user configuration and local environment files. Turn off command tracing. These Bash commands assume the credential has been injected through the environment. Start by reading only the card.

```bash
A2ACLI_AUTH="Bearer $SHU_KEY" a2a card get "$SHU_CARD_URL" -o json
```

The CLI uses [credentials](https://a2aproject.github.io/a2a-cli/advanced/security/#credentials-on-the-wire) for card reads and calls. A card can declare an endpoint on a different host. Verify that the selected endpoint is the expected gateway URL and use HTTPS across hosts. For the Paper lookup service, run this command once, then check the caller and target in [Call history](../platform/observe.md).

```bash
A2ACLI_AUTH="Bearer $SHU_KEY" a2a send -a "$SHU_CARD_URL" --transport jsonrpc --a2a-version 1.0 -o jsonl "Look up 10.34190/ejel.22.6.3380"
```

For streaming tasks, add `--stream` and inspect each chunk and task status line. For gRPC, pass the interface’s `tenant` from the card to `--tenant`. See [Cross-language support and the official CLI](../reference/compatibility.md#cross-language-support-and-the-official-cli) for the tested operations. For regular use, configure a [host-scoped credential helper](https://a2aproject.github.io/a2a-cli/guide/credentials/). Keep keys out of Skills, scripts and command arguments.
