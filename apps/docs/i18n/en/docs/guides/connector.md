# Connect via Connector

Your A2A server is running at `127.0.0.1:4400`. You can reach it from your workstation, but your colleagues and the gateway cannot. Run **Connector** on the workstation to open a connection to Shunhua. Authorized colleagues can find the service in the space catalog. The gateway forwards requests over that connection to your local server. You can keep inbound ports closed.

| What your application does | How Connector helps |
| --- | --- |
| Accept calls from colleagues | `shunhua connect` shares a running A2A server. The service continues to run on your workstation |
| Also call other services | The optional [`--client` proxy](#call-another-service-from-a-local-agent) adds space credentials to outbound requests. Your A2A client constructs requests and handles responses |

If the gateway can already reach your service, [register its card directly](../platform/register.md). For an ordinary HTTP endpoint or function, [add A2A support](./adapt.md) first. Both connection methods use the same space catalog, permissions and [call topology](../platform/observe.md).

To see the commands, open **Connect agent → Already supports A2A → Offer a service · Server → Share a local service via Connector**. First, [check the local interface requirements](#prepare-the-local-service).

## Install and verify

To use English prompts in Connector and its packaging tool, set `$env:SHUNHUA_LANG = 'en'` in PowerShell or `export SHUNHUA_LANG=en` in Bash. Use `zh-CN` for Simplified Chinese. Connector checks `SHUNHUA_LANG`, `LC_ALL`, `LC_MESSAGES` and `LANG` in order. The first nonempty value selects the language, with Chinese as the fallback. The Node.js template uses a separate setting, `SHU_LANG=en`.

In the dialog, check the OS and processor of the computer running your service. Browsers may misidentify the processor. For example, select macOS · Apple Silicon for an M-series Mac. Choose **Download Connector** for the ZIP and **SHA256SUMS** for its checksum file. You can copy the SHA-256 digest and compare it with a value from your administrator over a trusted channel. Ask for the root certificate if the site uses a private certificate authority.

1. Place the ZIP and verified checksum manifest in an empty directory. In PowerShell run `Get-FileHash -Algorithm SHA256 .\shunhua-*.zip` and compare the entire value with the entry for that file. On Linux run `sha256sum -c SHA256SUMS`. On macOS run `shasum -a 256 -c SHA256SUMS`. Stop if verification fails.
2. Extract the ZIP into a version-specific directory and add it to your user `PATH`. Run `shunhua --version` and check the version, operating system and architecture. The system credential store must be unlocked. Connector uses Credential Manager on Windows, Keychain on macOS and Secret Service on Linux.
3. For an upgrade, verify the new package first. Wait for work in progress to finish and press `Ctrl+C` to stop sharing. Keep the original directory and device key. Switch `PATH`, verify the version, reconnect with the same profile and check the agent ID. To roll back, switch to a compatible earlier package and check any outstanding tasks using the original identity.

## Prepare the local service

Use your own service or start the [Python paper lookup](../examples/python.md) on port 9999 or the [Node.js checklist](./starter.md) on port 4400. Keep the service running and check the following conditions.

- Serve the card at `/.well-known/agent-card.json`. Review descriptions, examples and extensions. Remove secrets and private data before sharing service information with the private deployment.
- The first interface in the card must use A2A 1.0 JSON-RPC. Use the same scheme (HTTP or HTTPS), loopback IP and explicit port for the card and the endpoint. Connector resolves `localhost` to `127.0.0.1`. For IPv6, use `[::1]`.
- Expose only the A2A paths. Use a plain service path without query parameters, escapes, redirects or fragments. Other local processes can reach an anonymous service. Run it only in a trusted single-user environment.

## Sign in and publish

By default, space members can call a published service and read message content. For sensitive services, publish in a controlled space first, [restrict access](../platform/spaces.md#set-service-permissions) and then invite members.

Use an account that belongs to the target space. For multiple deployments, set a separate `SHUNHUA_PROFILE` for each deployment’s commands. Profile names are case-insensitive and can contain letters, digits, hyphens and underscores.

Connector uses the system trust store by default. If your [deployment uses a private CA](../deployment/network.md), verify the PEM root certificate through a trusted channel. Set `SHUNHUA_CA_FILE` to its absolute path for every command. Connector then trusts only the certificates in that file and continues to verify hostnames. Restart Connector after updating the file.

Open a second terminal on the workstation and copy the two commands from the dialog one at a time. The sign-in command includes the current site as `--server`. To enter the site manually, use the example below. Use the service’s root URL and replace 4400 with your port.

```sh
shunhua login
shunhua connect http://127.0.0.1:4400
```

1. Enter the deployment’s HTTPS origin, email address and password. Select the space by number. For local development, an HTTP loopback address also works.
2. Check the deployment, space, service name and version. At `Authorize and bind this local service? [y/N]`, enter `y` or `yes` only if you agree to let the gateway read the listed card, check the listed endpoint and send calls to it.
3. Wait for **Service online** and the agent ID. Keep the local process running while the gateway reads the card again through the connection and checks the endpoint with `OPTIONS`.
4. Stay connected and click **Finish and refresh** in the dialog. Ask a colleague in the same space to open **Agents → Playground** and send a message from the card’s examples. The Checklist assistant should return two items for `Check order; Contact warehouse; Check order`. Verify the sender and target in **Call history**. Applications use the [space gateway card](../reference/catalog.md).

To test direct registration and have a colleague review the calls, run a second instance as described in the [two-team example](../examples/team.md).

## Share a local service that requires authentication

Use a secret manager to inject credentials into the Connector process environment. Create a UTF-8 file named `local.json` that only you can edit. Review the file before use. Specify the exact RPC URL and environment variable names. In this example Connector uses the same API key for a protected card and local calls.

```json
{
  "rpcUrl": "http://127.0.0.1:4400/rpc",
  "card": true,
  "apiKey": { "header": "X-API-Key", "valueEnv": "LOCAL_AGENT_KEY" }
}
```

Run `shunhua connect --auth local.json http://127.0.0.1:4400`. The scheme, hostname and port must match `rpcUrl` exactly. The path must match the first interface in the card. For a public card, omit `card` to send authentication headers only on RPC calls. OPTIONS checks connectivity. Verify permissions with an authorized call after connecting.

Select the fields your local service requires. Choose at most one of Bearer, Basic and OAuth 2.0 for the Authorization header. Each can work with one independent API key header and mTLS.

| Method | Fields to add |
| --- | --- |
| HTTP Bearer | `"bearerEnv": "LOCAL_AGENT_TOKEN"` |
| HTTP Basic | `"basic": { "username": "operator", "passwordEnv": "LOCAL_AGENT_PASSWORD" }` |
| OAuth 2.0 client credentials | `"oauth2": { "tokenUrl": "https://id.example.com/token", "clientId": "workstation", "secretEnv": "LOCAL_CLIENT_SECRET", "scopes": ["agent.call"] }` |
| Mutual TLS | Use an HTTPS loopback URL and add `"certFile": "client.pem", "keyFile": "client-key.pem"`. Connector uses the certificate for the card, service calls and probes. |

Connector uses `client_secret_basic` at the approved HTTPS token endpoint and caches Bearer tokens in memory based on their lifetime. For private certificate authorities, set `caFile` at the top level for the local service and inside `oauth2` for the issuer. Use PEM files for certificates and private keys. Relative paths resolve from the command’s working directory. After rotating local credentials or certificates, press Ctrl+C and run the connection command again.

Connector checks the card and each skill’s authentication requirements locally. With `--auth`, the card uploaded to the deployment omits local security schemes and requirements, signatures and the extended card capability. All authorized callers in the space share one local identity. Grant only the permissions it needs and review responses for sensitive data.

## Call another service from a local agent

Enable the local proxy to call a downstream service as an agent. Your application supplies a **local credential** to the proxy. Connector adds the agent’s **space Client key** to requests sent to the current deployment.

For this example, keep the Checklist assistant online. In another terminal, start the [Paper lookup service](../examples/python.md). Use the [Python client](../examples/python.md#4-implement-the-client) to call the Checklist assistant as Paper lookup. Both services belong to the same space and have distinct agent IDs.

1. Use a secret manager to generate a temporary local credential. Prefix 32 random bytes encoded as 43 unpadded base64url characters with `shp_`. Inject `SHUNHUA_PROXY_TOKEN` only into this Connector process and its calling application.
2. With the profile you used to sign in, run the command below and check both permissions before confirming. New identities get the Client role automatically. For an existing identity, enable Client under **Agents → Manage** first. If you already share Paper lookup separately, stop that connection with `Ctrl+C`.

```sh
shunhua connect --client 7441 http://127.0.0.1:9999
```

3. Use the local catalog URL printed in the terminal to find the target. Alternatively, copy the Checklist assistant’s **Space gateway card URL** and replace only the site origin with `http://127.0.0.1:7441`. Keep the entire path.
4. In a Bash terminal with the Python environment active, run this command to set `SHU_KEY` only for the Python process. Enter the **local proxy card URL** when prompted, then send `Check order; Contact warehouse; Check order`.

```bash
SHU_KEY="$SHUNHUA_PROXY_TOKEN" python client.py --gateway
```

5. Check both items in the response. In **Call history**, verify that Paper lookup called the Checklist assistant. When finished, stop the connection with `Ctrl+C` and run `unset SHUNHUA_PROXY_TOKEN` in both Bash terminals.

Only send the local credential to the verified local proxy and reject redirects. Include `Authorization: Bearer {SHUNHUA_PROXY_TOKEN}` for catalog queries, card reads and A2A 1.0 JSON-RPC calls. When delegating, forward only the [trace and delegation context](../reference/gateway.md#cross-service-tracing) for the current request.

Connector automatically creates a 90-day Client key only if the identity has never had one. After a reset, the next request uses the new key. If authorization fails, the key expires or ownership changes, ask the maintainer to [review the credentials](../platform/identity.md). Disabling Client pauses outgoing calls while the service can still receive requests. Disabling the agent stops new calls in both directions.

The proxy forwards up to 16 regular requests at once and reserves two additional slots for catalog queries, card reads, task queries and cancellations. Each service call has a 10-minute limit. The gateway or client can set a shorter timeout. Excess requests receive HTTP 429. For long tasks, keep the task ID and query it as the original caller.

## Disconnect and recover

Check the Connector status under **Agents → Manage**. The connection status shows whether the tunnel is online. **Health** shows service endpoint checks. Press `Ctrl+C` to stop sharing. The published entry then shows as offline.

After a network interruption or gateway restart, leave Connector running. It rechecks the session, space permissions, device binding and card. Sent requests may still be running. Query the task under the original identity or check local logs before resubmitting. If authorization expires, sign in again. If the card or addresses change, rerun the connection command and confirm the details.

Connector can reuse the identity when the device, deployment, account, space, service name and card URL all match. Run `shunhua space` to switch spaces and confirm the binding there. Use `shunhua logout` to sign out. Add `--forget-device` only if you intend to discard local bindings. All bindings under one profile share a device key.

The site entry point must support WebSocket upgrades, long-lived connections and SSE streaming. Route both the connection and service calls to the same Shunhua server.

## Package Connector for your team

Docker builds all six packages and their checksum files with the console. Check the version and digests at `/downloads/connector/index.json` on your site. For separate distribution, follow the steps below to select a version and target.

Build from the repository root at the selected revision using Go 1.26 or later. Keep the standard library sources, license and patent notice under the directory reported by `go env GOROOT`. The packaging tool verifies the target binary’s Go version against the toolchain and includes third-party notices.

Replace `pilot1` with a unique build version and record the source revision. Windows, Linux and macOS support both amd64 and arm64. Examples include `windows/amd64`, `linux/amd64` and `darwin/arm64`.

```sh
go -C connector run ./pack -version pilot1 -target windows/amd64
```

Collect the ZIP and `SHA256SUMS` from `output/connector-dist/shunhua-pilot1-windows-amd64`. Share the checksum separately through a trusted team channel. Keep the third-party notices in the ZIP. Package and verify each target separately.
