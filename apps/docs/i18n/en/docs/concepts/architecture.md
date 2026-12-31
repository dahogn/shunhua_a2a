# Architecture

Shunhua Server combines the service directory, access control, A2A forwarding and call records. Team members use the console to manage spaces and try services in the browser. Applications can call the gateway directly. Each target service processes requests in its own runtime.

## Follow a request

```mermaid
flowchart TB
    subgraph S["Shunhua Server"]
        G["Gateway · Check and forward"]
        G --- R["Directory and space permissions"]
        G --- O["Task ownership and call history"]
    end
    UI["Console · Browser"] -->|Signed-in session| G
    C["A2A client · Application"] -->|Space key| G
    R --- DB[("PostgreSQL")]
    O --- DB
    G -->|Direct endpoint| A["Reachable A2A server"]
    G -->|Reverse tunnel| X["Connector"]
    X -->|Loopback| B["A2A server on a workstation"]
```

The arrows show the direction of service requests. Connector initiates the connection to Shunhua, so a workstation can keep its service listening on loopback. In a private Compose deployment, the `gateway` container handles incoming HTTP traffic and the `api` container validates and forwards A2A requests. See [ports and proxies](../deployment/network.md) and [running the gateway only](../deployment/install.md#run-the-gateway-only).

## Share a service

1. **Publish the service.** The maintainer [registers the Agent Card](../platform/register.md) and checks its capabilities and addresses. Use the upstream endpoint when the gateway can reach the service directly. Use [Connector](../guides/connector.md) for services accessible only on the local workstation. Check the card and the service endpoint separately.
2. **Discover the service.** The client can [search the space directory](../reference/catalog.md) by skill or read a known gateway card. The gateway card lists available capabilities and endpoints. Every call to an endpoint requires permission.
3. **Send a request.** Shunhua Server checks access for the space, caller identity and target. It attaches upstream credentials according to the service configuration. Clients send their personal or agent space keys only to Shunhua. The gateway can use different A2A bindings on each side. See [protocol compatibility](../reference/compatibility.md) and the [call sequence](../reference/gateway.md).
4. **Handle the response.** A service can reply directly or return a task, status updates and artifacts. The gateway records who owns the task. To continue, query, subscribe to or cancel it, use the original space, caller identity and target.

## Interpret a result

| Question | Evidence to check |
| --- | --- |
| Did the service receive the request? | Check the delivery stage, response and errors in [Call details](../platform/observe.md#troubleshoot-a-failed-call). If delivery started and no reply arrived, verify receipt using the original task or message ID |
| Did the work finish? | Inspect the [task state and artifacts](./how-it-works.md). A valid protocol response can describe a task that is still running or has failed |
| Which requests belong to one delegation? | The application passes a [correlation token](../guides/autonomous-agent.md#link-downstream-calls-in-the-topology) when making a downstream call. The gateway checks the parent call and caller identity before linking the delegation to the conversation |
| Who can review the result? | [Space permissions](../platform/spaces.md#set-service-permissions) control discovery, calls, visibility of call relationships and access to content separately. Task operations still require the original caller identity |

Use a Trace ID to compare log entries. A shared ID or overlapping timestamps alone cannot establish delegation. The gateway observes traffic that passes through it. Service providers record internal model, tool and database activity. Try the [two-team example](../examples/team.md) to see which calls are visible.
