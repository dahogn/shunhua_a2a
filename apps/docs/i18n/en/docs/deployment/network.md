# Domains, internal services and gateway limits

The private deployment binds host ports to `127.0.0.1` by default. Check [Docker port isolation](https://docs.docker.com/engine/network/port-publishing/) and the host firewall, especially with Docker Engine versions earlier than 28. For team access, run a trusted HTTPS reverse proxy on the same host. Use separate domains for the site and gRPC. Keep the database port local.

```mermaid
flowchart TD
    U["Browser, Connector or HTTP client"] -->|HTTPS| P["Site endpoint"]
    G["gRPC client"] -->|TLS| Q["gRPC endpoint"]
    P -->|HTTP 8080| C["gateway · reverse proxy"]
    C -->|Pages and docs| W["web · console"]
    C -->|"/api and /spaces"| A["api · gateway and management API"]
    Q -->|h2c 50052| A
    A --> D[("db · PostgreSQL")]
    A -->|Direct access| S["Internal A2A service"]
```

## Set the public URLs

These examples use the default host ports. Replace both domains with your own. Use the root path and include the scheme and any nonstandard port.

| Setting in the deployment’s `.env` | Proxy upstream | Purpose |
| --- | --- | --- |
| `BETTER_AUTH_URL=https://agents.example.com` | `http://127.0.0.1:8080` | Sign-in origin, email links, HTTP gateway and docs |
| `GRPC_PUBLIC_URL=https://grpc.example.com` | `h2c://127.0.0.1:50052` | [gRPC gateway](../reference/gateway.md#grpc) with TLS terminated at the edge proxy |

You can use `deploy/Edge.Caddyfile` with a separate Caddy instance on the host. Configure [certificate issuance and trust](https://caddyserver.com/docs/automatic-https) according to your organization’s policy. Set these variables for the **outer Caddy process**, separately from the Compose `.env` file.

```text
SHUNHUA_SITE=agents.example.com
SHUNHUA_GRPC_SITE=grpc.example.com
SHUNHUA_HTTP_UPSTREAM=127.0.0.1:8080
SHUNHUA_GRPC_UPSTREAM=127.0.0.1:50052
```

With any reverse proxy, preserve site paths and application request headers. Support SSE streaming, long-lived Connector WebSocket connections and [cleartext HTTP/2 upstreams](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#upstream-addresses) for gRPC. For a private root certificate, follow the [Connector guide](../guides/connector.md#sign-in-and-publish) to configure trust on workstations.

After changing a URL, run `docker compose up -d --build --wait` to update the API and the URLs embedded in the docs at build time. Check `/api/health` and the addresses in a [gateway card](../reference/catalog.md). With the console enabled, also test HTTPS sign-in, `/llms.txt` and `/docs/en/llms.txt`. For a gateway-only deployment, append `gateway` to the command and [rebuild web](./install.md#run-the-gateway-only) when restoring the console.

## Sign-in sources and trusted proxies

Sign-in logs and rate limits use the direct peer address seen by `gateway` by default. If all sign-ins show a single proxy address, check the following.

1. At the outermost proxy, remove incoming `X-Real-IP`, `Forwarded` and `X-Forwarded-*` headers. Set `X-Forwarded-For` to the connection’s actual peer address and set `X-Forwarded-Host` and `X-Forwarded-Proto` from the verified host and scheme. Each subsequent trusted proxy appends its peer address to the right.
2. Sign in over HTTPS and check **Platform admin → Sign-in log**. Verify that only controlled proxies can connect to `gateway` from the addresses in question. If other clients can connect directly through the same Docker gateway or NAT address, isolate the entry point first.
3. Set `SHUNHUA_TRUSTED_PROXIES` in `.env` to a space-separated list of actual proxy IP addresses or dedicated subnets. For example, use `SHUNHUA_TRUSTED_PROXIES=192.0.2.10/32 192.0.2.11/32`.
4. Run `docker compose up -d --no-build --wait gateway`. Sign in from different clients and compare source addresses. For trusted peers, the proxy [reads the forwarding chain from right to left](https://caddyserver.com/docs/caddyfile/options#trusted-proxies-strict) and sends the first non-proxy address to the API.

## Allow internal services

For direct registration, check reachability **from the `api` container**. Inside the container, `127.0.0.1` refers to that container. A developer can [share a service with Connector](../guides/connector.md) if it listens only on their workstation’s loopback interface.

**Allowing an internal address applies to the entire site.** Any space can try to register it. Enable [upstream authentication](../platform/register.md#upstream-authentication) for sensitive services and configure [space permissions](../platform/spaces.md#set-service-permissions) separately. Public destinations are allowed by default. Enforce any egress restrictions for `api` at the network layer. For a private CA, check trust in each client on both the workstation and the container.

Add internal addresses to `.env` by purpose. Use commas between entries and keep existing entries such as `starter`. The card and service endpoints each require a full URL match, including the scheme, port, path and trailing slash. An internal mail relay matches by host and port.

```text
TRUSTED_AGENT_CARD_URLS=https://translate.intra.example.com/.well-known/agent-card.json
TRUSTED_AGENT_RPC_URLS=https://translate.intra.example.com/rpc
TRUSTED_OAUTH_TOKEN_URLS=https://identity.intra.example.com/oauth/token
TRUSTED_SMTP_SERVERS=smtp.intra.example.com:587
```

Use HTTPS in production. Plain HTTP with credentials is restricted to explicitly allowed internal destinations. OAuth token requests have a separate allowlist for internal URLs. Use HTTPS, with explicitly allowed HTTP loopback URLs reserved for tests. The token endpoint must respond directly. Client certificates go to the approved service endpoints. The gateway uses its system trust store for token requests.

Run `docker compose up -d --no-build --wait gateway`. [Read the card and connect the service](../platform/register.md) in a space, then send a shareable test message in **Playground**. A successful card read verifies the card URL. A real call verifies the service endpoint and upstream authorization and may incur model fees. Test email separately under [Security](../platform/spaces.md#configure-email).

### Trust an internal CA for HTTPS upstreams

If the workstation can read the card but the `api` container cannot verify the issuer, check the certificate chain and hostname. When an extra root is necessary, verify the public CA certificate through a trusted channel and save it as `intranet-ca.pem` one level above the deployment directory. Mount only the public certificate and ensure the container’s `node` user can read it.

In `compose.private.yaml`, add [NODE_EXTRA_CA_CERTS](https://nodejs.org/api/cli.html#node_extra_ca_certsfile) under `api.environment` and replace the same service’s `volumes` entry. Keep all other fields. The excerpt shows just the two settings to change.

```yaml
services:
  api:
    environment:
      NODE_EXTRA_CA_CERTS: /run/intranet-ca.pem
    volumes: !override ['../intranet-ca.pem:/run/intranet-ca.pem:ro']
```

Setting the variable only in the host’s `.env` does not pass it into the container. Run `docker compose up -d --no-build --wait gateway`, read the card again over the actual HTTPS URL and test the service endpoint. Include the Compose configuration and CA certificate in [backups and updates](./operations.md#backup).

## Gateway limits and timeouts

Set the desired integer values in `.env`. Wait for in-flight requests to finish, then run `docker compose up -d --no-build --wait gateway`. This also updates the `api` container if its configuration changed.

| Setting | Default | Scope |
| --- | --- | --- |
| `GATEWAY_CALLER_RPS` / `GATEWAY_TARGET_RPS` | 32 / 128 | Requests per second from one identity to one target, and from all identities to that target |
| `GATEWAY_CALLER_CONCURRENCY` / `GATEWAY_TARGET_CONCURRENCY` | 8 / 32 | In-flight requests in the same two scopes |
| `GATEWAY_CONNECT_TIMEOUT_MS` | 8000 | Establishing a connection, including DNS resolution and the security handshake |
| `GATEWAY_FIRST_FRAME_TIMEOUT_MS` | 60000 | Time from connection readiness to the first complete reply or streaming event |
| `GATEWAY_IDLE_TIMEOUT_MS` | 60000 | Waiting for the next streaming event |
| `GATEWAY_TOTAL_TIMEOUT_MS` | 300000 | One operation, including incremental reads and waiting for the client to receive data |
| `GATEWAY_CONNECTION_IDLE_MS` | 15000 | Time to retain idle upstream connections. Set to 0 to disable reuse. |
| `GATEWAY_CHAIN_MAX_DEPTH` | 8 | Maximum depth of a verified delegation branch. The original request is level 1. |
| `GATEWAY_CHAIN_MAX_CALLS` | 64 | Total service calls shared by the original request and all verified branches |

Use positive integers except for the optional zero idle retention. Each API instance tracks rates and concurrency separately. A browser session and a personal key share one identity. Switching protocols or rotating keys keeps the same quota. Messages, subscriptions and task listing share a quota. `GetTask` and `CancelTask` each have a separate quota of the same size. The gateway immediately rejects requests over the limit. Delegation limits apply to [verified links](../reference/gateway.md#link-delegated-calls-and-enforce-limits).

Upstream connections are isolated by target, synced version, endpoint and approved IP. HTTP and gRPC each cache up to 128 groups. A group holds up to four idle HTTP connections or one gRPC channel. Upstreams can close a connection early. After a disconnect or timeout, [check the original task](../reference/gateway.md#troubleshoot-failed-calls) before resubmitting.

Complete the [backup and cross-team trial](./operations.md) before launch.
