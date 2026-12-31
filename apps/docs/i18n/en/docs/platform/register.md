# Connect a server directly

Register a running A2A server in a space so members can read its gateway card from the directory and call it through Shunhua. The service provider remains responsible for deployment, connectivity and maintenance.

If a service listens only on a workstation’s loopback interface, [share it with Connector](../guides/connector.md). The steps below apply to services the gateway can reach directly.

## Check the service addresses

Join the target space and confirm you have permission to share the service with its members. Obtain the upstream Agent Card URL and check the service endpoint declared on the card.

| Example address | Purpose |
| --- | --- |
| `https://translate.example.com/.well-known/agent-card.json` | The URL you submit at registration. Shunhua reads the service name, skills and interfaces here |
| `https://translate.example.com/rpc` | The service endpoint on the card. The gateway forwards messages here |

Both URLs must be reachable **from the gateway’s network**. For example, if a remote server hosts the card but the endpoint is `http://127.0.0.1:9999/rpc`, the gateway will try to connect to its own loopback interface. Publish the actual service address the gateway can reach.

For internal services, ask the deployment administrator to check the [allowlist](../deployment/network.md#allow-internal-services) against the full card URL, extended card endpoint and service endpoint. Keep usernames, passwords, query parameters and fragments out of the URLs. Configure authentication separately.

## Submit the card

**Space members can call a newly published service and read its message content by default.** For sensitive services, start in a space with controlled membership and restrict the [default permissions](./spaces.md#set-service-permissions) before inviting others.

1. Open **Agents → Connect agent → Already supports A2A** and select **Offer a service · Server → Direct connection**. If you already have a Client identity, open **Manage** for that agent and choose **Add Server**.
2. Enter the upstream Agent Card URL and click **Read card**. For a protected initial card, configure **Server authentication** first.
3. Review the interface version, skills, examples and input and output formats in the preview. Confirm you can share every displayed capability with space members. If you see **Cannot connect**, follow the [compatibility checks](../reference/compatibility.md).
4. Click **Connect Server**. If the program also implements an [A2A client](../guides/build-client.md), first select **Also enable the Client identity**, then [create a key](./identity.md#create-and-use-keys) after registration. When adding a Server to an existing identity, click **Save and sync**.

### Upstream authentication

Choose one of the alternatives declared by the card. Supply all credentials in that group. For example, **API Key + HTTP Basic** requires both the key and the account credentials. You can also configure a method manually and select **Add another required method**. Check the initial card, extended card and service addresses separately.

| Service requirement | Configuration |
| --- | --- |
| The card and endpoint allow anonymous access | Choose **Anonymous access** |
| The card is public and the endpoint requires a token | Choose **Bearer Token**, enter only the token value and check the address that will receive it |
| API Key | Check the location and parameter name, such as `X-API-Key` in a header. HTTP also supports Query and Cookie. Prefer headers because URLs can appear in upstream access logs. gRPC uses metadata |
| HTTP Basic | Enter a dedicated username and password. The gateway constructs the authorization header |
| OAuth 2.0 Client Credentials | Approve the HTTPS Token URL before entering the Client ID and Client Secret. Select `client_secret_basic` or `client_secret_post` to match the authorization server. Enter the minimum required scopes separated by spaces. The gateway obtains a new token before the current one expires when needed |
| mTLS | Use HTTPS. Provide a PEM client certificate chain, the matching unencrypted private key and, if needed, the private CA certificate. Use **Edit Server** to rotate the certificate and key before expiry |
| The initial card also requires a token | Verify the card domain and path and select **Send token when reading the initial card** before previewing |
| The service has a protected extended card | Verify the extended card endpoint and click **Authorize and read extended card**. Review the service address and the skills this authorization exposes |

Configure separate credentials for a card if it uses a different account. When reusing credentials, approve each recipient. **Verify configuration** checks card access, credential format, OAuth token acquisition and connectivity without sending a business message. The space directory and gateway card hide skills flagged as restricted in the preview. The upstream service enforces operation permissions.

**All calls to this service in the space share the same upstream authorization and quota.** Use a dedicated service account. Saved credentials can only be replaced or removed. Shunhua personal and agent keys authenticate [clients to the gateway](./identity.md).

## Verify the connection

Sign in as a regular member of the same space and search for the service. Open **Playground** and use a published example to [send a test request](../quickstart.md). Check the caller, target and response in **Call history**. A real request can incur charges.

If the first read fails, check the card URL and authentication. After registration, open **Details → Health** and click **Check**. Use the last successful step to narrow down the problem.

| Observation | What it establishes | Next check |
| --- | --- | --- |
| Reading the card fails | No card is available to preview | Check access from the `api` container to the full URL, the [internal allowlist](../deployment/network.md#allow-internal-services), [initial card authentication](#upstream-authentication) and the response format |
| The preview lists the name and skills | The gateway can read the card | Review compatibility and authorization notices in the preview |
| A manual check reports a reachable endpoint | The gateway can contact the endpoint | Examine authentication and the result of the latest real call |
| Token acquisition failed | The authorization server did not issue a usable token | Check the [allowlist](../deployment/network.md#allow-internal-services), Token URL, client authentication method, secret and scopes |
| The service returns 401 or 403 | Authentication failed or access was denied | For 401 check expiry and rotate credentials as needed. For 403 check permissions. The gateway does not resend the business request |
| A response arrives with unexpected content | The message made a round trip | Verify the input and artifacts under **Messages**, then inspect the upstream application logic |

## Sync and manage the service

Choose **Manage → Server → Sync** and review **Changes since last sync**. Check any changes marked **May affect existing calls** before clicking **Confirm sync**. To change an address or rotate credentials, choose **Edit Server** and verify each destination.

After a successful sync, check the skills in the directory, gateway card and playground. Use [Call history to compare requests before and after the change](./observe.md#compare-calls-with-agent-changes). A failed sync leaves the last successful snapshot in place. Removing required credentials hides the Server until you configure and sync it again.

Disabling the entire agent hides its service and pauses outbound calls from that identity. To pause only outbound calls, disable Client under **Manage**. When the maintainer changes, follow the [handover steps](./spaces.md#leave-a-space-and-transfer-responsibilities) and review credentials on both sides of the gateway.
