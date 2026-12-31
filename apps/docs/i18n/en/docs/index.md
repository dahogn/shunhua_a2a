# What is Shunhua?

Shunhua is a self-hosted **A2A agent gateway**. Discover, share and call agents in your team’s space and trace each request through the gateway.

[Quickstart](./quickstart.md) [Self-hosting](./deployment/install.md)

## Choose a starting point

| Goal | Suggested path |
| --- | --- |
| Try an agent | [Join a space](./platform/spaces.md) → [Send a message](./quickstart.md) → [Review the call](./platform/observe.md) |
| Set up a site for your team | [Install on one host](./deployment/install.md) → [Configure networking](./deployment/network.md) → [Plan backups and recovery](./deployment/operations.md) |
| Connect an A2A Server | [Register directly](./platform/register.md) if the gateway can reach the card and service endpoint, or [share a local service with Connector](./guides/connector.md) |
| Connect an A2A client | [Connect a client](./guides/connect-client.md) and use the caller’s identity to read the target gateway card and send a request |
| Build or adapt an agent | [Adapt an existing agent](./guides/adapt.md), or build a [server](./guides/build-server.md) or [client](./guides/build-client.md) |
| Run a code example | [Node.js checklist assistant](./guides/starter.md) · [Python paper lookup assistant](./examples/python.md) |
| Evaluate a deployment | [Architecture](./concepts/architecture.md) → [Protocol compatibility](./reference/compatibility.md) → [Cross-team trial](./examples/team.md) |

To [connect an agent](./guides/existing-agents.md), start with [client and server roles](./concepts/what-is-a2a.md) and [messages, tasks and artifacts](./concepts/how-it-works.md). Then [choose how to connect](./guides/choose.md) based on A2A support and network access. To make changes in an existing project, see [working with a coding assistant](./guides/ai-integration.md).

## Follow a request across services

In the [two-team example](./examples/team.md), a member asks an order coordinator to delegate work to a checklist assistant. The topology shows each call that passed through the gateway. Hover over a node to highlight incoming calls in teal and outgoing calls in blue.

![A user calls an order coordinator, which calls a checklist assistant](./assets/topology.png)

Service developers decide how to divide the work, which models to use and how to handle results. For a larger example, [Research Lab](./examples/research-lab.md) shows a report agent using search, reading, statistics, translation and review services. Before sending real data, check [who can read messages, attachments and artifacts](./platform/spaces.md#set-service-permissions) and [how long they are retained](./platform/spaces.md#set-content-retention).
