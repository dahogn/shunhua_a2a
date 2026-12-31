# Build an A2A client

A client selects an interface from the target card, constructs a request and turns a message or task into a result your application can use. Start with a known service and add catalog discovery when needed. An outbound-only client needs no public card or listening port.

## Read the card and choose an interface

Use an SDK in your application’s language to read the target Agent Card. Check the skill and input and output formats. Select a supported version, binding and URL from the same `supportedInterfaces` entry.

- **Direct call**. Read the original card and follow the service’s authentication requirements. You can [start the local Python server](../examples/python.md#3-start-the-server-and-check-its-card) and read `http://127.0.0.1:9999/.well-known/agent-card.json`.
- **Through Shunhua**. Read the target’s [space gateway card](../reference/catalog.md). Use the same caller identity for catalog queries, card reads and service calls. Send space credentials only to a verified gateway.

## Send a message

This example uses A2A 1.0 over JSON-RPC. Save the request as `message.json` in UTF-8. In your application, generate a new `messageId` for each new message. The JSON-RPC `id` matches the request with its response.

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "SendMessage",
  "params": {
    "message": {
      "messageId": "lookup-001",
      "role": "ROLE_USER",
      "parts": [{ "text": "Look up 10.34190/ejel.22.6.3380" }]
    }
  }
}
```

From the same directory, call the endpoint advertised by the local example. In Windows PowerShell, use `curl.exe`.

```sh
curl -sS -H "Content-Type: application/json" -H "A2A-Version: 1.0" --data-binary "@message.json" http://127.0.0.1:9999/rpc
```

Expect the title and the year 2024 in `result.message.parts`. For another service, use its card to choose the URL, input and authentication. See [Gateway and tasks](../reference/gateway.md) for other bindings.

## Handle the response

| Result | What your client does next |
| --- | --- |
| Direct message | Read each Part according to its content type and pass it to your application |
| Task | Save the task and context IDs. Check the state first. Read artifacts if complete, or query or subscribe while processing continues |
| Task requires input | Send a new message ID with the original task ID, context ID, target and caller identity |
| Error or timeout | Distinguish transport errors, protocol errors and task failures. If delivery is uncertain, check the call history or original task before repeating an operation |

Use the [complete Python client](../examples/python.md#4-implement-the-client) to check card reads, sending and response handling. Then [connect your client](./connect-client.md) and verify its identity in your space. Add [dynamic discovery and calls](./autonomous-agent.md) when the application needs to select a target at runtime.
