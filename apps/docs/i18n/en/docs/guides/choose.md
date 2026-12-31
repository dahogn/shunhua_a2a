# Choose how to connect

To try a colleague’s service in the browser, open the [playground](../quickstart.md). To connect your own application, open **Connect agent** from **Overview** or **Agents**. Check which A2A capabilities it already has for the work you want to do.

## Step 1. Check the capabilities you need

| Goal | Test first | If it works | If the capability is missing |
| --- | --- | --- | --- |
| Offer a service | Use an A2A client to read your card, send a test message and receive a valid message or task | Choose **Already supports A2A → Offer a service · Server** | [Adapt your application](./adapt.md) or [build a server](./build-server.md) |
| Call another service | Your app reads the target card, sends an A2A request and handles a reply or task | Choose **Already supports A2A → Call a service · Client** and [configure the identity and target](./connect-client.md) | [Build a client](./build-client.md) |
| Accept a request and delegate work | Test each direction independently | Configure both roles on the same agent | Keep the working side and add the missing capability |

An HTTP endpoint, a chat function or an API key alone tells you little about A2A support. Check [versions, bindings and authentication](../reference/compatibility.md). For a missing capability, select **Needs A2A support** to find examples or [copy a prompt for your coding assistant](./ai-integration.md).

## Step 2. Choose a network path for a server

Check the card and service endpoint **from the gateway’s environment**. Reading the card in a browser on the development machine only confirms local access.

| Network conditions | Action |
| --- | --- |
| The gateway can reach the card and the advertised endpoint | [Connect the server directly](../platform/register.md). Preview the card and check authentication before publishing |
| The service runs on workstation loopback and meets the local interface requirements | [Connect via Connector](./connector.md). The workstation opens the connection to the gateway |
| The card loads but its endpoint refers to another machine’s loopback address or a blocked port | Correct the card or [gateway network configuration](../deployment/network.md) and check reachability again |

Outbound-only clients can skip this step. If your server is already published, add a Client under **Manage**. During direct registration, you can enable the Client identity at the same time.

## Step 3. Verify each direction

Use a message you can share. For a server, have an authorized member find it by skill and try it in the catalog. For a client, have your app read the target gateway card and send a message. Check the caller and target in [Call history](../platform/observe.md), then locate the call in the topology. An app that delegates work should have an incoming call and a separate downstream call.

## Troubleshoot the connection

| Symptom | What to check |
| --- | --- |
| You can read the card locally but the gateway preview fails | Reachability from the gateway, card authentication and internal network access rules |
| The preview succeeds but shows no usable endpoint | A2A protocol version and transport. The card’s `version` is the service’s own version |
| You can read the card but sending a message fails | Service endpoint, upstream authorization and recent call errors |
| Call history shows your personal identity | The type and source of the key used at runtime. Use only masked identifiers while troubleshooting |
| The program can call other services but colleagues cannot find it in the directory | Confirm the Server is configured and enabled, and that its card synced successfully |
