# Build an A2A server

Start with one complete call. A client reads your Agent Card and sends a message. Your server passes the input to a business function and returns the result. Choose your own language and framework. An [A2A SDK](https://a2a-protocol.org/) for your language can handle the protocol.

## 1. Define a skill you can test

For a paper lookup, the input is text containing a DOI and the output is a title and year. Pick one known record and one missing record. Write down the expected reply for each. A single skill with clear inputs and outputs is enough to get started.

## 2. Publish an Agent Card

Serve the card at `/.well-known/agent-card.json` to describe the service and how to call it. Direct registration also accepts a custom card URL.

| What to include | How a client uses it |
| --- | --- |
| Name, description and service version | Identify the service |
| IDs, descriptions, tags and examples in `skills` | Find a skill in the space catalog and see what to ask |
| Default and per-skill input and output formats | Choose text, files or structured data the service handles |
| `supportedInterfaces` | Read the address, protocol version and binding from the same entry |
| Capabilities and authentication requirements | Decide whether to stream and how to authenticate |

Here is one interface entry for the local example. See the [Python paper lookup assistant](../examples/python.md#2-implement-the-server) for the complete card. Advertise only capabilities you implement. Authorized users can read the card, so keep descriptions and examples safe to share.

```json
{
  "url": "http://127.0.0.1:9999/rpc",
  "protocolBinding": "JSONRPC",
  "protocolVersion": "1.0"
}
```

## 3. Handle requests and return results

Bind your SDK request handler to the advertised endpoint. When it receives `SendMessage`, check the input format and required fields, then run your application function.

| Situation | Server response |
| --- | --- |
| The result is ready immediately | Return a `Message` with the result in the request context |
| A lookup completed without a match | Return an explicit business result so the caller knows the search ran |
| The operation needs time, additional input or staged delivery | Return a `Task`, persist the task and context, update the state and deliver output as an `Artifact` |
| Invalid input or execution failure | Use the corresponding SDK protocol error or failed task state and include a safe explanation |

Start with a single reply and add [tasks, follow-up input and artifacts](../concepts/how-it-works.md) as needed. For later queries and cancellation, enforce task ownership throughout the operation.

## 4. Verify and connect

1. Read the card from the caller’s environment. Check the endpoint URL and [supported protocol combinations](../reference/compatibility.md).
2. Use the [minimal client request](./build-client.md#send-a-message) or an official SDK to test both records. Reading the card only confirms that the card URL is reachable.
3. If the gateway can reach the card and service endpoint, [connect the server directly](../platform/register.md). For a workstation service, check the [Connector requirements](./connector.md). After publication, try it in the catalog and verify the call in history.

For runnable examples, see the [Node.js checklist assistant](./starter.md) and the [Python paper lookup assistant](../examples/python.md). To delegate to another service, [build an A2A client](./build-client.md).
