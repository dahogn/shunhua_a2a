# Integration principles and architecture

Shunhua connects agents through A2A. **Choose any language, framework and model.** Check whether your application can receive or send A2A requests, then configure the corresponding roles in your space. To try a colleague’s service in the browser, go straight to the [playground](../quickstart.md).

## Why use Shunhua if two agents can already communicate?

In the [two-team example](../examples/team.md), the Order coordinator acts as a **Client** when it calls the Checklist assistant, a **Server**. They can communicate directly over A2A if the coordinator can reach the original Agent Card and service endpoint and meet the service’s authentication requirements.

To share the Checklist assistant with a team, have the coordinator read its **space gateway card** and use the coordinator’s space credentials. The dashed line shows a direct call. Solid lines show the request through Shunhua. The service owner chooses how the gateway reaches the same server.

```mermaid
flowchart TB
    A["Order coordinator<br/>A2A client"] -.->|Original card| S["Checklist assistant<br/>A2A server"]
    A -->|Gateway card| G["Shunhua gateway<br/>Authorize and log"]
    G -->|Direct access| S
    G -->|Reverse tunnel| X["Connector"]
    X -->|Loopback| S
```

When you connect a server directly, the gateway reaches the server itself. The client still calls through the gateway. With Connector, the workstation opens a connection first and the gateway forwards requests over it.

## What Shunhua adds for a team

| Goal | Direct A2A call | Through Shunhua |
| --- | --- | --- |
| Find a service | The caller obtains the target’s original card | Search the [space catalog](../platform/discover.md) by skill, try the service and get its gateway card. Programs can use the [catalog API](../reference/catalog.md) |
| Share a local service | The caller needs network access to the service | [Connector](./connector.md) opens a connection from the workstation to Shunhua. The gateway forwards requests over it to a server listening on loopback |
| Manage access | The caller authenticates with the target service | The caller uses space credentials. The gateway checks [permissions](../platform/spaces.md) and authenticates upstream according to the service configuration |
| Investigate a failure | Compare logs from the two agents | Select an edge in [Call topology](../platform/observe.md). Check the caller, target, duration and error in Call history. Permissions and retention determine which messages you can read |

The coordinator still decides when to delegate and how to use the result. **The topology shows only traffic through the gateway.** Calls to the original service URL bypass the gateway even if both agents are registered. [Compare both paths with the same Python example](../examples/python.md#compare-direct-and-gateway-calls) to see the request, response and edge in Call topology.

Next, learn about [A2A servers and clients](../concepts/what-is-a2a.md) or [choose how to connect](./choose.md).
