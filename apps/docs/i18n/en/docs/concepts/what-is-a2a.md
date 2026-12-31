# A2A servers and clients

**Agent2Agent (A2A)** defines how independent programs describe their capabilities, exchange messages, track tasks and deliver results. The client and server can use different programming languages, frameworks and models.

Developers decide which services their applications call, when to call them and how to use the results. Shunhua provides a space directory and a gateway that authenticates, forwards and records A2A calls.

## Two roles in a request

The **client** sends a request. The **server** receives and processes it. The role depends on the direction of the request, so one program can play both roles.

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Translation service
    participant T as Terminology service
    C->>S: Translate a technical document
    opt The application needs to check a term
        S->>T: Look up the term
        T-->>S: Return the approved wording
    end
    S-->>C: Return the translation
```

The translation service acts as a server when it receives a translation request and returns the result. When it asks the terminology service about a term, it acts as a client. The developer of the translation service implements this second call. They can use a fixed rule or let a model choose among authorized tools.

Shunhua lets you enable both roles for one agent. Your program implements the Server and Client behavior. The maintainer registers an Agent Card. The caller identifies itself to the gateway with [space credentials](../platform/identity.md). A personal script can use a personal key for testing and still needs to send A2A requests.

## Application code and platform settings

| Role | Your program implements | In Shunhua |
| --- | --- | --- |
| Server | Publish an Agent Card, accept requests and return messages or tasks | [Connect directly](../platform/register.md) or [via Connector](../guides/connector.md) and grant access |
| Client | Read a target card, send a request and handle a reply, follow-up input or task state | [Configure an identity](../guides/connect-client.md) and obtain a space credential and target gateway card |
| Both | Process incoming requests and decide when to make a downstream call | Enable both roles on the same agent and use its own Client identity for outbound requests |

For example, receiving a translation request requires a server. Looking up a term requires code that calls the terminology service. With the Client identity enabled, the gateway can attribute the downstream call to the translation service.

## A2A and MCP

A2A lets agents communicate with one another. The [Model Context Protocol (MCP)](https://modelcontextprotocol.io/docs/getting-started/intro) lets applications access tools, resources and prompt templates. A service can use both protocols.

```mermaid
flowchart TB
    C[Client] -->|A2A translation request| S[Translation service]
    S -->|MCP tool call| M[Term lookup tool]
    M --> D[(Terminology database)]
```

Here the translation service uses MCP to look up terms. Its developer could switch to a database API and keep the same public A2A interface. See the [official comparison of A2A and MCP](https://a2a-protocol.org/latest/topics/a2a-and-mcp/).

- [A2A messages, tasks and artifacts](./how-it-works.md) explains response types and how to continue a task.
- [Choose how to connect](../guides/choose.md) based on the direction of the call and network access.
