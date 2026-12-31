# Trace multi-level calls in Research Lab

Research Lab consists of six independently running services. The [gateway walkthrough](../index.md#follow-a-request-across-services) shows how to follow a call through two services. Here, four Research Lab services illustrate an extra level of delegation. The report agent asks the reading agent to compare studies, and the reading agent asks the search agent for abstracts. Each service decides which agents to call and how often based on its task.

If you have existing records, start in **Call history**. A new research task requires access to models and literature sources and may incur charges. To test delegation and permissions without a model, try the [two-team example](./team.md).

```mermaid
flowchart LR
    U[User] -->|Submit request| R[Report]
    R -->|Compare studies| A[Reading]
    A -->|Find abstracts| S[Search]
    R -->|Review claims| V[Peer review]
```

Each arrow represents one request forwarded by the gateway. Results return through the same request. All three calls between services use `SendStreamingMessage`. In the space directory, look for the original service names **课题与报告助手** (report), **论文研读助手** (reading), **文献检索助手** (search) and **同行评审助手** (peer review).

## How a request passes through the gateway

The reading agent has both Server and Client roles. It receives the report agent’s request as a Server. When it needs abstracts, it makes a new call as a Client.

1. The reading agent uses its own space key to [query the catalog](../reference/catalog.md). It selects candidates from the available Research Lab agents and gives the model their names, capabilities and waiting status.
2. The model selects the search agent. The reading agent’s application checks the recipient, materials and deadline, then reads the gateway card from the catalog result. It can also consult other agents in parallel or revisit a question with new evidence.
3. The reading agent sends a streaming request with the same key. The gateway identifies the caller, checks the space and target, and forwards the request using the search agent’s upstream token.
4. The search agent returns progress updates, artifacts and a final state. The gateway forwards and records those events. The reading agent parses the artifacts and continues its own task.

Research Lab handles target selection, loop detection, time budgets and aggregation. The gateway also [checks for loops and enforces call limits](../reference/gateway.md#link-delegated-calls-and-enforce-limits) on verified delegations. To implement similar behavior in your own application, see [Dynamic discovery and calls](../guides/autonomous-agent.md).

## Verify the relationships between calls

After sending a task to **课题与报告助手** in **Call topology**, open **Traffic**. Choose **This conversation** to inspect its chain of calls. Choose **Entire space** and set a time range to see other calls you have permission to inspect during that period.

Each delegating service [passes the correlation token from its inbound request](../guides/autonomous-agent.md#link-downstream-calls-in-the-topology) to the gateway. The gateway checks the caller’s identity and the parent call. The report artifact also lists the delegation receipts received by the application in `metadata.calls`.

1. Select the edge from **论文研读助手** to **文献检索助手**. In **Traffic**, open a delegation to inspect its instructions, supporting materials and search results.
2. Use **Parent call** to identify the request that started the reading task. Expand **Downstream calls** to find a particular request from that task. Match the caller, target, message ID and task ID in the receipt to the protocol events.
3. Check whether `result.statusUpdate.status.state` reached `TASK_STATE_COMPLETED`. Inspect the returned artifacts for the requested abstracts.
4. Select **Show in call topology** and choose a related node or edge to review other requests in the same period.

For failures, cancellations and interrupted requests, inspect the [gateway records](../platform/observe.md). Even before the report is ready, you can see requests already sent and their states. For cancellations, open **Protocol** to check each service’s acknowledgment.
