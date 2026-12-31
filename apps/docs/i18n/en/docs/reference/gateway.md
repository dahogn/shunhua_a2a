# Send messages and manage tasks through the gateway

Copy the target service’s **Space gateway card URL** from **Agents → Details → Connection**. Get the caller’s space key from **Developer settings**. For your first call, run the [Python client](../examples/python.md#4-implement-the-client) or copy an example for the skill from **Playground → Call from code**.

```mermaid
sequenceDiagram
    participant C as Client
    participant G as Shunhua gateway
    participant S as Target service
    opt Card URL unknown
        C->>G: Search the catalog with the space key
        G-->>C: Visible services, call permissions and card URLs
    end
    C->>G: Read the gateway card with the same key
    G-->>C: Interface URLs, protocols and capabilities
    C->>G: SendMessage
    G->>G: Check identity and permission to call
    G->>S: Call anonymously or use configured upstream credentials
    S-->>G: Message or task
    G-->>C: Return the result
```

Select an [A2A 1.0 binding](https://a2a-protocol.org/v1.0.0/specification/) from `supportedInterfaces` on the [gateway card](./catalog.md#read-the-gateway-card). Each of the six operations requires a space key and protocol version. All three bindings share space permissions, task ownership and call history.

| JSON-RPC method | HTTP+JSON path relative to the interface URL | gRPC method |
| --- | --- | --- |
| `SendMessage` | `POST /message:send` | `SendMessage` |
| `SendStreamingMessage` | `POST /message:stream` | `SendStreamingMessage` |
| `GetTask` | `GET /tasks/{id}` | `GetTask` |
| `ListTasks` | `GET /tasks` | `ListTasks` |
| `CancelTask` | `POST /tasks/{id}:cancel` | `CancelTask` |
| `SubscribeToTask` | `POST /tasks/{id}:subscribe` | `SubscribeToTask` |

## HTTP+JSON (REST)

Save the card’s `HTTP+JSON` URL as `SHU_REST`. For message sends, submit the `params` object from [Send a message](#send-a-message) directly as the body. Use the path for task IDs and query parameters for list filters.

Run this command in Bash with the [credentials from the catalog example](./catalog.md#search-for-services). It retrieves the first ten tasks for the current identity on a service that supports `ListTasks`.

```bash
printf '%s\n' "Authorization: Bearer $SHU_KEY" | \
  curl -q --fail-with-body --no-location --globoff -H @- \
    -H "A2A-Version: 1.0" "$SHU_REST/tasks?pageSize=10"
```

A successful response contains the result object directly. For streaming, each SSE event contains a `StreamResponse`. Check the HTTP status and `error.details` in the error object. After the stream starts, look for `event: error`.

## gRPC

Read the host and port from the `GRPC` URL. Use the [official A2AService Protobuf definition](https://github.com/a2aproject/A2A/blob/v1.0.0/specification/a2a.proto). Copy the card’s `tenant` unchanged into the field of the same name on every request. Send `authorization: Bearer <space key>` and `a2a-version: 1.0` in the metadata. For server streaming, read each `StreamResponse` in order. On error, decode `google.rpc.Status` from `grpc-status-details-bin` to inspect the A2A error reason.

The local Compose deployment uses cleartext HTTP/2 on `127.0.0.1:50052` by default. The development API uses port 50051. For a remote deployment, configure the [gRPC endpoint and TLS](../deployment/network.md) and compare `GRPC_PUBLIC_URL` with the address in the card.

## JSON-RPC

Send an HTTP POST to the URL in the `JSONRPC` entry. The following sections cover [messages](#send-a-message), [additional input](#provide-additional-input), [streaming](#stream-a-response) and [task operations](#query-subscribe-and-cancel).

## Send a message

This request uses the translation service from the [catalog API example](./catalog.md). Use the address returned in your own card and the initiating caller’s space key.

```http
POST /spaces/team/agents/translator/ HTTP/1.1
Host: shunhua.example.com
Authorization: Bearer {SHU_KEY}
A2A-Version: 1.0
Content-Type: application/json
Accept: application/json
```

Send a JSON object. The gateway limits the entire request body to **8 MiB**, including encoded inline files and protocol fields.

```json
{
  "jsonrpc": "2.0",
  "id": "rpc-1",
  "method": "SendMessage",
  "params": {
    "message": {
      "messageId": "msg-1",
      "role": "ROLE_USER",
      "parts": [{ "text": "Translate the sentence “The service is available.” into Simplified Chinese." }]
    }
  }
}
```

A direct message reply contains the translation in `result.message`.

```json
{
  "jsonrpc": "2.0",
  "id": "rpc-1",
  "result": {
    "message": {
      "messageId": "msg-2",
      "contextId": "ctx-3",
      "role": "ROLE_AGENT",
      "parts": [{ "text": "服务可用。" }]
    }
  }
}
```

The outer `id`, a string or number, pairs one request with one response. Assign a unique `messageId` to each new message. For a successful non-streaming send, read `result.message` or `result.task`. When you receive a task, inspect `status.state` before deciding what to do next.

## Provide additional input

If a translation request omits the target language, the service can return `result.task` with `TASK_STATE_INPUT_REQUIRED`. For task `task-7` in context `ctx-3`, send a new message in the same space to the same target using the original caller identity.

```json
{
  "jsonrpc": "2.0",
  "id": "rpc-2",
  "method": "SendMessage",
  "params": {
    "message": {
      "messageId": "msg-3",
      "taskId": "task-7",
      "contextId": "ctx-3",
      "role": "ROLE_USER",
      "parts": [{ "text": "Translate into Simplified Chinese." }]
    }
  }
}
```

Set `message.taskId` to `result.task.id` from the previous response. Completed, failed, canceled and rejected tasks are terminal. To continue discussing the topic, send a new message with the same `contextId` and omit the old `taskId`.

## Stream a response

If the gateway card declares `capabilities.streaming: true`, change the first request’s `method` to `SendStreamingMessage` and set `Accept: text/event-stream`. This sends a new message. If you already sent a non-streaming request and received a task ID, use `SubscribeToTask` to receive further events without sending the same request twice.

Read `data` from each SSE event. Check every JSON-RPC response for `error`. The official SDK handles event boundaries. These two consecutive events follow earlier task events omitted here.

```text
data: {"jsonrpc":"2.0","id":"rpc-3","result":{"artifactUpdate":{"taskId":"task-8","contextId":"ctx-4","artifact":{"artifactId":"translation","parts":[{"text":"服务可用。"}]},"lastChunk":true}}}

data: {"jsonrpc":"2.0","id":"rpc-3","result":{"statusUpdate":{"taskId":"task-8","contextId":"ctx-4","status":{"state":"TASK_STATE_COMPLETED"}}}}

```

- `result.message` holds a direct reply. `result.task` holds a task snapshot.
- `artifactUpdate` carries artifact data. Separate artifacts by `artifactId`. Use `append` to decide whether to append to or replace existing data. `lastChunk` marks the final chunk for that artifact.
- `statusUpdate` reports task progress. Use the task state to determine completion. If the stream breaks before a final state arrives, query the task by ID first.

## Query, subscribe and cancel

POST these operations to the same target URL. Here is a complete request body for the original task.

```json
{
  "jsonrpc": "2.0",
  "id": "rpc-4",
  "method": "GetTask",
  "params": { "id": "task-7" }
}
```

| Method | Example `params` | How to read the result |
| --- | --- | --- |
| `GetTask` | `{"id":"task-7"}` | `result` is the task. Inspect `result.status.state`. |
| `SubscribeToTask` | `{"id":"task-7"}` | Receive future SSE events for this task. Requires streaming support. |
| `CancelTask` | `{"id":"task-7"}` | Ask the service to cancel. Check the returned state or error. Closing the receiving window only disconnects the client. |
| `ListTasks` | `{"pageSize":10}` | For a 1.0 upstream, read `result.tasks` and `result.nextPageToken`. For a 0.3 upstream, expect `-32004`. Keep task IDs and use `GetTask`. |

Task and context ownership is scoped to **space, caller identity and target agent**. The gateway filters by ownership before paginating. `pageSize` defaults to 50 and accepts 1 to 100. Pass the exact nonempty `nextPageToken` as `params.pageToken` with the same filters. Stop when the token is empty.

## Cross-service tracing

Send a single [W3C `traceparent`](https://www.w3.org/TR/trace-context/) in an HTTP header or gRPC metadata. For the next hop, reuse the received context or create a child span with your tracing library. The gateway preserves valid trace IDs and creates a unique span ID for each call. Missing or invalid context starts a new trace.

Use the trace ID to find related calls. Task queries still require the original caller identity. The gateway independently verifies delegation. Use random identifiers in `traceparent`. Keep user, session and business information out of tracing fields.

## Link delegated calls and enforce limits

When processing a message forwarded by the gateway, a service can read `x-shunhua-invocation-link` from HTTP headers or gRPC metadata. To delegate work to another service in the same space, use the calling agent’s own key and copy the received value unchanged into `x-shunhua-parent-link`. Keep this token in request-local state only. Exclude it from messages, logs and shared variables.

The gateway verifies the recipient, space and parent call, then checks the current branch for cycles and depth. If A delegates to B, a call from B back to A on that branch is rejected. Two parallel branches can each call C. The original request and all verified branches share a total call budget. Each admitted service call counts even if the connection fails. Reading and canceling existing tasks each have independent quotas.

A cycle, excessive depth or exhausted call budget returns HTTP `429` or gRPC `RESOURCE_EXHAUSTED`. Check the delegation logic. Branch limits persist across one-second rate windows. Without a valid token, the gateway still enforces identity, permissions, task ownership and traffic limits on every request. It records each call independently. Chain budgets cover verified relationships only.

## Troubleshoot failed calls

| Check in order | Inspect | Action |
| --- | --- | --- |
| 1. HTTP | `401`, `403`, `404` or `413` | Check [credentials, space and target URL](./catalog.md). Reduce attachments or divide large inputs when necessary. |
| 2. JSON-RPC | `error.code` and `error.message`, even for HTTP `200` | Check the version header, method, parameters and target capabilities. For a missing task, verify the original identity and task ID. |
| 3. Task | Failed, rejected or input-required states in `result` | Read the status message. Supply additional input on the original task. Investigate failures and rejections first. |
| 4. Output | Completed task with missing or inaccurate results | Inspect messages and artifacts in [Call history](../platform/observe.md). Contact the maintainer if needed. |

HTTP `429` or gRPC `RESOURCE_EXHAUSTED` means the request was limited before forwarding. Follow the error guidance to lower concurrency or request rate, or [check the delegation budget](#link-delegated-calls-and-enforce-limits).

After three consecutive connection, DNS, TLS, upstream response timeout or stream idle failures for a service, this gateway instance pauses new calls to that service. It returns HTTP `503` or gRPC `UNAVAILABLE`. You can still query or cancel existing tasks. The gateway schedules an automatic check after ten seconds. You can also start a check from the space. A successful HTTP OPTIONS or gRPC connectivity check resumes forwarding. A real call is needed to verify credentials and task execution.

The gateway records results for authenticated calls to services in the same space. If permission is denied or the target is disabled, it stores only call metadata. Unauthenticated, cross-space and unknown-target requests leave transport type and status diagnostics only. The delivery start timestamp means the connection was ready. Check target records or task state to establish whether the work ran.

[Gateway limits and timeouts](../deployment/network.md#gateway-limits-and-timeouts) cover connection setup, first response, intervals between events and total duration separately. A timeout before the response starts can return HTTP `504` or gRPC `DEADLINE_EXCEEDED`. After a stream starts, inspect error events and call history. Work can continue upstream after a timeout or disconnect. If you have a task ID, query it as the original caller first to avoid duplicate requests and charges.
