# Node.js checklist assistant

This example uses Node.js 24 and npm to demonstrate both A2A roles. The Server turns `Check order; Contact warehouse; Check order` into two checklist items. Optionally, enable the Client to delegate to another service. No model key is required. For applications in other languages, choose a path in the [integration guide](./choose.md).

## 1. Download and start the assistant

If an admin has enabled `starter`, [connect the deployed sample](../deployment/install.md#connect-the-sample-service). It uses English when the admin sets `SHU_LANG=en`. To run it locally, open **Connect agent → Needs A2A support → Run the Node.js example · Checklist assistant** and download the template, or get the code below.

To develop your own service, create an empty directory called `starter-demo`. Copy `apps/web/public/starter/agent.mjs` from the repository or select **Download template** at the top of this guide. Save `agent.mjs` in the new directory. Open a terminal there, make sure `SHU_KEY` and `SHU_ENDPOINT` are unset for other services, then run these commands.

```sh
npm init -y
npm install --save-exact @a2a-js/sdk@1.3.0 express@5.2.1
node agent.mjs --lang=en
```

Keep the process running and open the [local Agent Card](http://127.0.0.1:4400/.well-known/agent-card.json). Check that the name is **Checklist assistant** and `supportedInterfaces` includes `http://127.0.0.1:4400/rpc`.

## 2. Send your first message

Open another PowerShell or Bash terminal. Run the entire command to send one non-streaming A2A 1.0 message.

```sh
node --input-type=module -e "
const message = {
  role: 'ROLE_USER',
  messageId: crypto.randomUUID(),
  parts: [{ text: 'Check order; Contact warehouse; Check order' }],
}
const response = await fetch('http://127.0.0.1:4400/rpc', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'A2A-Version': '1.0' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message } }),
})
if (response.ok === false) throw new Error('HTTP ' + response.status)
console.log((await response.json()).result.message.parts[0].text)
"
```

The following output confirms that the service received the message and returned a result.

```text
Checklist (2 items)
1. Check order
2. Contact warehouse
```

To add your own logic, replace `checklist(text)`, update the card’s description, skills and examples, then restart and retest.

## 3. Register in a team space

Choose how to publish the service based on what the gateway can reach.

- **The service runs only on your workstation.** In **Connect agent → Already supports A2A → Offer a service · Server**, choose **Share a local service via Connector**. Follow the [Connector guide](./connector.md) to sign in and connect. When the terminal shows **Service online**, select **Finish and refresh**. In **Agents**, check the service and maintainer. To try delegation, see the [two-team example](../examples/team.md).
- **The gateway can reach the service directly.** Follow the steps below. The template accepts anonymous requests by default. Restrict access with a firewall or reverse proxy. If the gateway runs on a different host or in a container, `127.0.0.1` refers to the gateway’s own environment.

| Environment variable | Default | When to set it |
| --- | --- | --- |
| `SHU_LANG` | Chinese | Set `en` for the English sample card and responses. You can also use `--lang=en` when starting the script |
| `SHU_NAME` | Checklist assistant in English | Give each team or instance a distinct name |
| `SHU_HOST` | `127.0.0.1` | Bind to a private address the gateway can reach |
| `SHU_PORT` | `4400` | Use another port or run a second instance on the same host |
| `SHU_ORIGIN` | `http://127.0.0.1` with the listening port | Advertise an origin the gateway can reach, such as `https://todo.example.org` |

1. Restart the service with the new environment. For internal addresses, ask an admin to [allow both the card and service URLs](../deployment/network.md#allow-internal-services), such as `https://todo.example.org/.well-known/agent-card.json` and `https://todo.example.org/rpc`.
2. [Register a Server](../platform/register.md) in the target space using the card URL printed in the terminal. For this first test, choose **Anonymous access** and verify the endpoint before connecting. If you plan to try delegation, select **Also enable the Client identity**.
3. Send `Check order; Contact warehouse; Check order` in the **Playground**. Check the sender, target and both items in [Call history](../platform/observe.md). Authorized members can read message content, so use data you can share.

## 4. Optionally delegate to another service in the same space

This example uses the **directly registered** Checklist assistant to initiate a call. Choose a downstream service that accepts and returns text. To use a second template instance, create `peer.env` in the same directory with these two lines.

```text
SHU_NAME=Warehouse assistant
SHU_PORT=4401
```

In another terminal run `node --env-file=peer.env agent.mjs --lang=en`. Register this instance as in step 3. These addresses work when both services and the gateway share the same loopback interface.

Set the variables below **only in the Checklist assistant’s runtime** and restart it. Keep the two credentials separate in a secret manager. Keep their values out of the template, command line, example files and messages.

- `SHU_INBOUND_TOKEN` authenticates requests from the gateway. Generate 32 independent random bytes in your secret manager and encode them as 64 hexadecimal characters or 43 unpadded base64url characters. Run a separate instance with a unique token for each space. Give the token only to that space’s gateway. Anyone who has the token can use the assistant to access the downstream service.
- `SHU_ENDPOINT` is the full `JSONRPC` URL in the Warehouse assistant’s [gateway card](../platform/discover.md), such as `https://shunhua.example.org/spaces/team/agents/warehouse/`. Check the domain, space and target. Use HTTPS for remote gateways.
- `SHU_KEY` is the Checklist assistant’s own [Client key](../platform/identity.md). The assistant uses it only when initiating a call through the gateway.

Go to **Checklist assistant → Manage → Server → Edit Server**. Select **Bearer Token** and enter the value of `SHU_INBOUND_TOKEN` without the `Bearer ` prefix. Leave **Send token when reading the initial card** unchecked. Select **Read card**, confirm that only the assistant’s `/rpc` endpoint receives the token and select **Save and sync**. Use HTTPS for remote deployments.

The card and `OPTIONS` remain available anonymously. The card now declares Bearer authentication for RPC. The anonymous request in step 2 should return HTTP 401. If the playground also reports an authentication error, check that the service and the current space use the same inbound token.

In the Checklist assistant’s playground, send `Delegate: Check order; Contact warehouse`. It sends the text after the colon to the configured service once. The second template instance should return two items. In **Call topology → This conversation**, verify the path **you → Checklist assistant → Warehouse assistant**. You can also open **Downstream calls** in the initial call’s details.

The template passes only this request’s [correlation token](./autonomous-agent.md#link-downstream-calls-in-the-topology) and `traceparent` as tracing context to the configured gateway. Use **Related calls** to inspect calls with the same trace and verified delegations.

The assistant handles ordinary input locally. Check the downstream service’s cost and data usage before delegating. If you receive no text within 30 seconds, review the downstream record before retrying. Press `Ctrl+C` in each service terminal when you finish testing.
