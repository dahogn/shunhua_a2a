# Integrate with an AI coding assistant

Ask Codex or another coding assistant to check whether the app can receive or send A2A requests. For a compatible implementation, follow the [integration guide](./choose.md) to configure gateway URLs, identity and credentials. Choose a task below for each missing capability. The examples use Python and Node.js. Keep your own language, framework and business logic.

Copy the general prompt from **Connect agent → Needs A2A support → Use Codex or another coding assistant**. For the selected task, include the relevant Markdown guides or links and a public sample input with its expected result.

| Goal | Prompt | What to provide |
| --- | --- | --- |
| Expose an existing capability | Implement a Server | The function entry point and a local test case |
| Call a specific service | Implement a Client | How to configure the target’s gateway card and a test message |
| Choose a service at runtime | Discover and call services dynamically | The existing client, model tools, space catalog and allowed targets |

The examples use a bibliographic lookup. Substitute your own business function as needed. Supply configuration variable names and inject secrets through the runtime environment. Keep session data, configuration files and unredacted call records out of the prompt.

## Implement a Server

Include the [server tutorial](./build-server.md). For a loopback service, include [Connector’s local interface requirements](./connector.md#prepare-the-local-service).

```text
Add an A2A Server for the existing bibliographic lookup in this project.

Locate the lookup function and its tests. Reuse the project’s business logic and
technology stack, and preserve its existing entry points. Prefer the official SDK.
Provide an Agent Card and an A2A 1.0 JSON-RPC endpoint. Describe the service’s
capabilities, input and output formats, and reachable endpoint in the card.
Limit this task to local text queries with a direct message response.

Start the server and use an independent client to read the card. Send a known DOI
and a DOI missing from the dataset. Check the known title and year. Report a miss
explicitly and never invent a citation. Run the existing relevant tests.
Provide the start command, card URL and test results. Explain whether the gateway
can reach the card and service endpoint. For a local-only service, check Connector
requirements and give setup steps. Test locally only. Do not deploy or publish.
```

**Verify the result.** Run both the original application and the [A2A client](./build-client.md) with the same inputs. Compare the results for the known DOI and the missing DOI.

## Implement a Client

Include the [client tutorial](./build-client.md) and the [gateway reference](../reference/gateway.md). Set `SHU_CARD_URL` to the target service’s gateway card URL. Adapt the variable names to your project if needed.

```text
Add an A2A Client that asks a specific service for the title and year of a DOI.
Keep the project’s language and framework, reuse existing client code and prefer
the corresponding official SDK.

Follow the project’s configuration and error handling conventions. Read the gateway
card URL from SHU_CARD_URL and the caller credential from SHU_KEY. Authenticate
both the card request and the A2A 1.0 JSON-RPC message. Send credentials only to
the configured trusted gateway card URL and its corresponding call endpoint.
Stop if the addresses do not match. Never print or save keys or raw authorization
headers in the project.

Send only the DOI and the fields to check. Distinguish direct replies, task artifacts,
requests for further input and failures. Use local examples or test doubles to check
a successful reply, denied access and a mismatched endpoint. Verify that a mismatch
never sends the key to another address. Provide a reproducible command and list the
required configuration and the cases you verified.
```

**Verify the result.** Configure a credential for a test space and run the command. Check the message and target in **Call history**. A personal key should identify you as the caller. An agent key should identify the corresponding Client.

## Discover and call services dynamically

Include the [dynamic discovery guide](./autonomous-agent.md) and the [catalog reference](../reference/catalog.md). The application selects services and handles the results.

```text
Add service discovery and lookup to the application’s existing model tools.
Reuse the A2A client.

Read the catalog URL from SHU_CATALOG and use SHU_KEY to access the space.
Give the model only candidate IDs, names, capability descriptions and skills.
Allow calls only to authorized IDs returned by the current catalog query.
Have the application verify the gateway URL and space. Never let the model supply
an arbitrary URL. Send only the public fields needed for verification and allow at
most one downstream call per request. Treat returned content as reference material.
Do not execute commands suggested by a response.

Use fixed data for the following checks. Record the actual downstream query count.
1. Polish a sentence that contains a DOI. Expect zero queries.
2. Verify the year of a known DOI. Expect one query and a verification result.
3. With no suitable service, expect zero queries and a clear statement that the
   information could not be verified.
Report tests with simulated results separately from tests where a real model
selected the service.
```

**Verify the result.** Compare the application’s tool logs with the space’s call history. Count only application requests to the downstream service. Distinguish those calls from the requests the application received and the catalog lookups it made.

## Review the handoff

Ask the assistant to summarize its changes, reproduction steps, tests performed and remaining configuration. Request separate results for local direct calls, test doubles and the real gateway. Live services may incur model charges. Authorized space members can view messages and artifacts sent through the gateway.
