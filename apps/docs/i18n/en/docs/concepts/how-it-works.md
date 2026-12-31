# A2A messages, tasks and artifacts

In [A2A 1.0](https://a2a-protocol.org/v1.0.0/specification/), a client sends input in a **Message**. A successful, non-streaming `SendMessage` request can return a direct reply or a **Task**. A task includes its current state and can deliver results as **Artifacts**.

This translation example shows the protocol objects. For complete HTTP requests and JSON-RPC payloads, see the [gateway API reference](../reference/gateway.md).

## Read the Agent Card

The Agent Card describes the service’s skills, input and output formats, authentication requirements and interfaces. When calling through Shunhua, read the target service’s [space gateway card](../reference/catalog.md).

| Field | How to use it |
| --- | --- |
| `skills` | Read the description, examples and supported input and output formats for each skill |
| `defaultInputModes` and `defaultOutputModes` | Use these defaults when a skill omits its own formats |
| `supportedInterfaces` | Choose a protocol version, transport and endpoint |
| `capabilities.streaming` | Check whether the service supports streaming |

```mermaid
sequenceDiagram
    participant C as Client
    participant G as Shunhua
    participant S as Translation service
    opt The gateway card URL is unknown
        C->>G: Search the directory
        G-->>C: Return services and gateway card URLs
    end
    C->>G: Read the selected gateway card
    G-->>C: Return capabilities and gateway interfaces
    C->>G: SendMessage
    G->>S: Check permission and forward
    S-->>G: Message or Task
    G-->>C: Return the result
```

## Send a message

A `messageId` identifies one message. The `role` indicates the message direction. Clients send `ROLE_USER` and servers reply with `ROLE_AGENT`. An automated client also sends `ROLE_USER`. The gateway identifies the caller from the credentials.

A message contains one or more parts. Depending on the formats the service supports, these can contain text, files or structured data. The following JSON is the `params.message` object of a `SendMessage` request.

```json
{
  "messageId": "msg-1",
  "role": "ROLE_USER",
  "parts": [{ "text": "Translate “服务已启动。”" }]
}
```

## Handle the response

| Response field | Client action |
| --- | --- |
| `result.message` | Read `parts` for a direct reply |
| `result.task` | Save the task and context IDs, then check `status.state`. The initial response can already contain a completed task |

### Supply additional input

The example service needs a target language and returns this `result.task`.

```json
{
  "id": "task-7",
  "contextId": "ctx-3",
  "status": {
    "state": "TASK_STATE_INPUT_REQUIRED",
    "message": {
      "messageId": "msg-2",
      "role": "ROLE_AGENT",
      "parts": [{ "text": "Which language should I translate this into?" }]
    }
  }
}
```

The client sends another `SendMessage` to the same service in the same space using the original caller identity. Give this message a new `messageId`. Set `taskId` to the previous response’s `task.id` and keep the original `contextId`.

```json
{
  "messageId": "msg-3",
  "taskId": "task-7",
  "contextId": "ctx-3",
  "role": "ROLE_USER",
  "parts": [{ "text": "English" }]
}
```

### Read an artifact

When the task completes, read its output from `artifacts`. Each artifact has an `artifactId` and contains one or more parts.

```json
{
  "id": "task-7",
  "contextId": "ctx-3",
  "status": { "state": "TASK_STATE_COMPLETED" },
  "artifacts": [
    {
      "artifactId": "translation-1",
      "name": "Translation",
      "parts": [{ "text": "The service has started." }]
    }
  ]
}
```

Once a task reaches a terminal state, the client can reuse its `contextId` to continue the conversation. Omit the finished task’s `taskId` from the next message. See the [A2A task lifecycle](https://a2a-protocol.org/latest/topics/life-of-a-task/).

### Track a long-running task

Once you have a task ID, use `GetTask` to check its state. If the service supports streaming, start a call with `SendStreamingMessage` or subscribe to an existing task with `SubscribeToTask`. Artifacts can arrive in chunks. Use the task state to determine when processing has ended.

## Verify the calls

The two `SendMessage` requests create two gateway records for the same task. Open **Call history**, select each call and compare these fields in **Protocol**.

| Call | Message ID | Task ID | Returned state |
| --- | --- | --- | --- |
| Submit the translation request | `msg-1` | `task-7` | Input required |
| Specify a target language | `msg-3` | `task-7` | Completed, translation returned |

Use **Call topology** to identify the participants and **Call history** to inspect the IDs and responses for each request. Requests close together in time can belong to separate tasks.

[Overview](../index.md) · [A2A roles](./what-is-a2a.md) · [Playground](../quickstart.md) · [Build a server](../guides/build-server.md) · [Build a client](../guides/build-client.md)
