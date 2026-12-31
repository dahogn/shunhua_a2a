# Check compatibility before connecting

Shunhua supports [all three standard A2A 1.0 bindings](https://a2a-protocol.org/v1.0.0/specification/). A client and an upstream service can each use JSON-RPC, HTTP+JSON (REST) or gRPC independently. For example, a client can query a task over REST after creating it over gRPC, provided it uses the same space, target and caller identity. Upstream services can also use 0.3 JSON-RPC.

## Interface selection and version conversion

An upstream card can declare its interface as follows.

```json
{
  "version": "1.0.0",
  "supportedInterfaces": [
    {
      "url": "https://translate.example.com/rpc",
      "protocolBinding": "JSONRPC",
      "protocolVersion": "1.0"
    }
  ]
}
```

`version` describes the service release. The gateway uses `protocolVersion` and `protocolBinding` **from the same interface entry**. The service, protocol and SDK each have their own version.

| Check | What Shunhua accepts or requires |
| --- | --- |
| Card preview | A2A 0.3, 1.0 and mixed-version cards. Review the published capabilities and authorization requirements. |
| Upstream service | The first supported interface in order, using one of the three A2A 1.0 bindings or a 0.3-series JSON-RPC interface without a tenant |
| Space gateway call | Select a supported 1.0 binding in the [gateway card](./catalog.md). gRPC requests must include the `tenant` from the selected entry. |
| Network | The gateway must reach the card, any required extended interface and the service endpoint individually. The operator must [allow full internal URLs](../deployment/network.md#allow-internal-services). |
| Upstream authentication | [Direct connections](../platform/register.md#upstream-authentication) support anonymous access, Bearer, Basic, API keys, OAuth 2.0 client credentials and mTLS. gRPC uses metadata for API keys. All methods in a required group must work together |
| Caller authentication | A personal or agent key issued in the current space. The playground uses the signed-in member’s identity. |

For mixed cards, the gateway tries `supportedInterfaces` in order before considering the top-level 0.3 `url`, `preferredTransport` and `additionalInterfaces`. If a 0.3.0 card lists a supported 1.0 JSON-RPC interface, the gateway selects that interface. Preview displays the selection. After a failed call, check the task state first. The gateway does not automatically retry with a different version.

For 0.3, the [official SDK adapter](https://github.com/a2aproject/a2a-js/blob/main/docs/compatibility-v0_3.md) converts messages, files, tasks and streaming events. Keep task IDs and use `GetTask` for queries. A 0.3 JSON-RPC upstream has no task listing operation. `ListTasks` returns `-32004`.

## Capabilities and limits

| Goal | Check |
| --- | --- |
| Send text, JSON or files | Read each skill’s input and output formats, then the card defaults. The 8 MiB gateway request limit includes encoded files. |
| Fill in a form | The playground prefers a usable inline JSON Schema from the service. The maintainer can supply one under **Manage → Playground form**. Check that the service accepts the resulting JSON. |
| Receive incremental artifacts or subscribe to tasks | The gateway card must declare `capabilities.streaming` as `true`. Track progress through events or task queries. |
| Receive progress notifications | The gateway card declares `pushNotifications: false`. Use streaming or polling in space clients. |
| Use protected skills | The maintainer approves the extended card and upstream permissions when [connecting a Server](../platform/register.md). Members read the gateway card synced to the space. |

## Compare direct and gateway calls

Call your own service directly with a known input. Repeat with the same client using [space credentials and the gateway card](./catalog.md). Two separate calls can have different task and context IDs. References should be consistent within each call. Compare results, event order and error categories. Check how many requests actually reached the service.

| Item | Gateway behavior |
| --- | --- |
| Card and authentication | Endpoint URLs and authentication declarations refer to the space gateway. The service receives only the upstream credentials its maintainer approved for that address. |
| Tasks | Queries go to the upstream interface. The gateway filters lists by space, target and caller, then paginates the filtered results. |
| Call details | Access to gateway records follows [service permissions](../platform/spaces.md#set-service-permissions) and [content retention](../platform/spaces.md#set-content-retention). |
| Errors | Standard protocol errors retain a recognizable category. Service operators investigate internal upstream addresses and diagnostic details. |

## Negotiate extensions

Before publishing, check whether the extension URIs can be shared with the space. Gateway cards expose negotiable HTTPS identifiers and required flags. Use public URLs free of credentials, query parameters and fragments. Avoid internal domains, loopback addresses and service endpoints. Descriptions and private parameters stay on the upstream card. Playground forms use separately validated inline definitions.

Follow [A2A service parameters](https://a2a-protocol.org/v1.0.0/specification/#326-service-parameters). Send a comma-separated list of URIs in the HTTP `A2A-Extensions` header or gRPC `a2a-extensions` metadata. The message body’s `extensions` field can describe how data is used. Negotiation still requires the service parameter. Declare all required extensions before sending a message. Missing one returns `ExtensionSupportRequiredError` (JSON-RPC `-32008`). Use only the subset the service confirms in response headers or initial metadata.

## Stream and resume

The first frame of a streaming send can be a message or a task snapshot. A subscription starts with a task snapshot. Process artifact chunks in arrival order. `lastChunk` marks the last piece of that artifact. Check the task state to decide whether processing is complete. Even a cleanly closed connection can leave the last state at `TASK_STATE_WORKING`.

After an interruption, keep the confirmed task and context IDs. Call `GetTask` using the original space, identity and target. If the task is still running, try `SubscribeToTask`. Include both IDs when supplying additional input. After cancellation, check the returned task state. If you never received a task ID, verify receipt with the service operator before retrying to avoid duplicate work.

JavaScript SDK 1.3.0 throws standard errors that occur before the first frame. For errors during a JSON-RPC stream, inspect `error.cause` for the standard category. REST uses the SSE `error` event. gRPC returns status and error metadata. A programmatic client disconnect stops forwarding. For browser playground sessions, the server continues receiving the response.

This version’s `GrpcTransportFactory` passes the address directly to grpc-js. Keep the interface’s `tenant` and dial `new URL(interfaceUrl).host`. For HTTPS, supply port 443 when the port is missing and configure TLS channel credentials. Local protocol regression tests use cleartext loopback channels and cover errors before and during streams across all three client bindings.

## Verify in a development environment

Install the workspace dependencies in an isolated development environment, start Docker and unset `WEB_URL` to avoid targeting another site. Run the appropriate command from the repository root. Tests use temporary identities and deterministic services. Install Playwright Chromium before browser tests.

| Path | Command | Coverage |
| --- | --- | --- |
| Three 1.0 bindings | `pnpm test:protocol` | [JavaScript SDK 1.3.0](https://github.com/a2aproject/a2a-js) direct and proxied calls, follow-ups across bindings, task isolation, extension negotiation, files, stream chunks and errors |
| 0.3 JSON-RPC upstream | `pnpm test:e2e tests/e2e/legacy.spec.ts -g "官方 0.3"` | SDK 0.3.14 service through the 1.0 gateway with text, JSON, files, browser follow-ups, resumed subscriptions and cancellation |
| [Connector](../guides/connector.md) and local proxy | `pnpm test:connector` | Publishing a loopback service, delegation between teams, key rotation, stream interruption and reconnection. Requires Go 1.26 or later and a working system credential store. |
| HTTP and gRPC upstream connection reuse | `pnpm test:connections` | Delivery counts for other services during a failure, first-frame latency and idle connection release. See `output/connections/connections.json`. |

## Cross-language support and the official CLI

In one space, a Python service registers directly and the gateway calls its JSON-RPC endpoint with a dedicated Bearer token. A Node.js service is shared through Connector and makes outbound calls via its local proxy. Each service initiates a streaming delegation. The test checks artifacts, completion, delegation links and tracing.

To reproduce this test, use Go 1.26 or later, a working system credential store and [A2A CLI 0.5.0](https://github.com/a2aproject/a2a-cli/releases/tag/v0.5.0). Follow the [Python guide](../examples/python.md#1-set-up-python) to create and activate a Python 3.13 environment. Install [a2a-sdk 1.4.1](https://pypi.org/project/a2a-sdk/1.4.1/) and Uvicorn. Return to the repository root and run the following commands.

```sh
a2a --version
pnpm test:interop
```

| CLI operation | Binding from CLI to gateway | Expected result |
| --- | --- | --- |
| Read card | HTTP GET | Correct target path, streaming capability, three interfaces and gRPC tenant |
| Send a message | JSON-RPC | A Message containing text |
| Stream an artifact | REST + SSE | A task snapshot, two chunks of one artifact and a completed state |
| Provide additional input | JSON-RPC → REST → gRPC | A reply on the same task and context, then a query showing completion |
| Cancel | JSON-RPC → gRPC → JSON-RPC | Cancellation while waiting for input, then a query showing the canceled state |

The test finds `python` and `a2a` on `PATH` by default. Set `SHUNHUA_TEST_PYTHON` or `SHUNHUA_TEST_A2A` to an absolute executable path to override either. Local loopback tests use cleartext HTTP/2. For remote deployments, use TLS and [verify the credential destination](../guides/autonomous-agent.md#switch-to-the-space-gateway).

## Minimal acceptance checks

1. **Read the card**. The maintainer can preview and sync the card. A regular member can find the service in the same space.
2. **Verify the gateway URLs**. Read the gateway card as the intended caller and check that its interfaces point to the correct space and target.
3. **Send a message with a known answer**. Use a public sample, verify the result, then check the identity, target and operation in [Call history](../platform/observe.md). Real services can incur charges.
4. **Test the features you use**. Verify artifact completeness for streams and task IDs for multi-turn input. A simple text request covers only that text path.

If the first two checks succeed and the third fails, [troubleshoot the gateway call](./gateway.md#troubleshoot-failed-calls) to distinguish permission, protocol, upstream and task problems.
