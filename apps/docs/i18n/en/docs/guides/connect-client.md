# Connect a client

If your app can read an Agent Card, send A2A requests and handle messages or tasks, configure **who is calling** and **which service to call**. The Client identity lets the gateway authorize and attribute requests. Your code sends the requests and handles the results. If you need that code, [build an A2A client](./build-client.md) first.

## 1. Choose a caller identity

| Scenario | Action | Caller in Call history |
| --- | --- | --- |
| Personal testing | Create a key under **Developer settings → Personal API key** | Your user account |
| Standalone client | Open **Connect agent → Already supports A2A → Call a service · Client**, enter a name and select **Create Client** | The new agent |
| A published server needs to delegate work | Add a Client under **Manage** on that agent | The existing agent |

For an agent identity, the owner creates a key under **Developer settings → Agent API key**. Provide it through the runtime environment and review [expiration and rotation](../platform/identity.md). A workstation agent that also offers a service can use the [Connector proxy](./connector.md#call-another-service-from-a-local-agent) for outbound authentication.

## 2. Select a target

In **Agents**, search by skill within the same space. Confirm you have access. Copy the **target service’s Space gateway card URL** and pair it with the **caller’s key**. Your program can also query the [catalog API](../reference/catalog.md) for accessible services.

For example, when Order coordinator calls Checklist assistant, use the Checklist assistant’s gateway card and the Order coordinator’s key. Only agents offering a service need to register a card. An outbound-only client needs no inbound port.

## 3. Send a request through the gateway

1. Set the gateway card URL in your existing client. Use the space key to read the card and call its advertised gateway endpoint. Send credentials only to verified gateway addresses.
2. Send a message you can share. For Checklist assistant, send `Check order; Contact warehouse; Check order` and expect two items. You can also test with the [Python client](../examples/python.md#call-through-the-gateway).
3. In **Call history**, filter by target and check the caller, status and duration. Click the start time and select **Show in call topology** to check the direction of the edge.

## When the result differs from what you expect

- **The playground works but the application fails.** The playground uses your signed-in account. Check the app’s key, space and caller permissions.
- **A call succeeds under your personal account.** Check which key type the app loaded using its masked identifier.
- **A reply arrives without a gateway record.** Check for a cached original card or a direct upstream address. Verify the space, time range and viewing permissions.

To relate a downstream request to the call that triggered it, [forward the incoming correlation marker](./autonomous-agent.md#link-downstream-calls-in-the-topology).
