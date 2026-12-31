# Single-host deployment

Run Shunhua on one host with Docker Compose. This guide starts the console, gateway, PostgreSQL and a rule-based checklist assistant. The assistant runs inside the Compose network and needs no model key.

**For an existing site**, keep the original `.env` and data volume. Follow [Updates, backup and recovery](./operations.md), or go directly to [Enable the sample on an existing site](#enable-the-sample-on-an-existing-site).

## Prepare the host

- Download or check out a complete copy of the selected release in a new directory. Run the commands from the repository root containing `deploy/init.mjs` and `compose.private.yaml`.
- Use [Docker Engine 28.1 or later](https://docs.docker.com/engine/release-notes/28/#2810) with Linux containers and [Compose 2.24.4 or later](https://docs.docker.com/reference/compose-file/merge/#replace-value) for `!override` support. For a separate builder, use [BuildKit 0.21 or later](https://github.com/moby/buildkit/releases/tag/v0.21.0). The images use [COPY --chmod](https://docs.docker.com/reference/dockerfile/#copy---chmod) to set read permissions on files and directories.
- The first build needs access to image registries, npm and dependency download hosts. Use Node.js 24 on the host or [initialize in a container](#install-in-stages).
- The default site listens on the host’s loopback interface. Limit access until you set up an administrator and a registration policy. For a remote host, start with a controlled tunnel to the loopback port or configure an [internal HTTPS endpoint](./network.md).

For multiple deployments on one host, use a separate directory, project name and free ports for each. Set these variables before initialization if required. Check your terminal for [environment variables that override file settings](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/).

| Variable | Default | Purpose |
| --- | --- | --- |
| `COMPOSE_PROJECT_NAME` | `shunhua-private` | Identifies the containers, networks and volumes |
| `SHUNHUA_WEB_PORT` | `8080` | Console, docs, management API and HTTP gateway |
| `SHUNHUA_GRPC_PORT` | `50052` | gRPC gateway |
| `SHUNHUA_DB_PORT` | `55432` | PostgreSQL |
| `SHU_LANG` | `zh-CN` | Set to `en` for English setup messages and the English sample agent |

## First start

With Node.js 24 installed, use one of the following commands to start the site and the English sample. To run just the platform, use `node deploy/init.mjs --up`.

**Bash**

```sh
SHU_LANG=en node deploy/init.mjs --up --starter
```

**PowerShell**

```powershell
$env:SHU_LANG = 'en'
node deploy/init.mjs --up --starter
```

The script creates `.env` in the repository root, selects `compose.private.yaml` and generates a database password, a sign-in secret and an API master key. Both examples save `SHU_LANG=en` for future builds of the sample agent. **Initialize each site once.** Restrict read access to the file and keep a separate encrypted backup. If the build stops, keep the file, fix the issue and use the Compose command at the end of the next section.

After a successful start, [check the services](#check-the-services).

## Install in stages

To set a domain, change ports or run just the gateway, use `node deploy/init.mjs` to generate the configuration first. Add `--starter` to include the sample. Check Docker for an existing project or volume with the same name before you start. Restoring credentials from a volume requires its original configuration.

On a Docker-only host, initialize with the command below in Bash on Linux or macOS. In Windows PowerShell, remove `--user "$(id -u):$(id -g)"`. Omit `--starter` for a platform-only deployment. The container uses the default project name and ports, so adjust the generated `.env` before starting a second deployment.

```sh
docker run --rm --user "$(id -u):$(id -g)" --mount type=bind,source=.,target=/repo node:24-alpine node /repo/deploy/init.mjs --starter
```

Confirm the project name, ports and site URL in `.env`. For the English sample, set `SHU_LANG=en` there. [Allow internal services](./network.md#allow-internal-services) as needed, then start the deployment.

```sh
docker compose -f compose.private.yaml up -d --build --wait
```

## Check the services

Run `docker compose ps`. Expect `db`, `api`, `gateway` and `web` to be `healthy`, along with `starter` if enabled. Subsequent commands use the generated `.env` to select the private deployment configuration.

On the deployment host, open the [health check](http://127.0.0.1:8080/api/health). Expect `{"database":"connected"}`. Replace the default origin in the links below with your own if you changed the port or domain.

To reach the default site over SSH, open another terminal on your workstation and run `ssh -N -L 127.0.0.1:8080:127.0.0.1:8080 HOST`. Replace `HOST` with your verified host alias. Keep that session open and use the workstation browser. For a custom port, keep both tunnel endpoints consistent with the site URL.

| Problem | Action |
| --- | --- |
| Existing `.env` or API key directory | Check your working directory. Use a fresh checkout for a new installation. Keep the original files for an existing site. |
| Existing project containers or database volume | Recover the original project configuration or choose a different project name and free ports. |
| Image or dependency download timed out | Check that both the Docker daemon and build containers can reach the required registries. Keep `.env` and retry the Compose command when connectivity returns. |
| Port in use | Update the port and verify the site URL in the generated file. Run the final command in [Install in stages](#install-in-stages). |
| Container not ready | Follow [Routine maintenance](./operations.md#routine-maintenance) to inspect status and logs. Check database connectivity and migration errors first. |

## Set up the first platform administrator

1. Open [Sign up](http://127.0.0.1:8080/register). If needed, choose **English** from the language menu. Create an account, open the [current account](http://127.0.0.1:8080/api/me) in the same browser, verify `user.email` and copy `user.id`. Sign out from the account menu.
2. On the deployment host, replace `USER_ID` with the copied ID. Check that the output shows the correct ID and `ADMIN`.

   ```sh
   docker compose exec -e SHUNHUA_LANG=en api node apps/api/dist/grant-admin.js USER_ID
   ```

3. [Sign in again](http://127.0.0.1:8080/login) and open **Platform admin → Security** from the account menu. Registration starts open. Close registration or [configure email](../platform/spaces.md#configure-email) before switching to invitations. Grant [space permissions](../platform/spaces.md#space-permissions) separately.

## Connect the sample service

Run `docker compose ps` and check that `starter` is `healthy`. If it is missing, [enable the sample](#enable-the-sample-on-an-existing-site) first. The steps below use `SHU_LANG=en`. Changing the console language leaves each service’s published card and replies intact.

In the workspace, select **Create space**. The sample already implements an A2A Server. Open **Overview → Connect agent → Already supports A2A**. Keep **Offer a service · Server → Direct connection** selected and click **Use private deployment example**.

![The private deployment example’s card URL in the Offer a service tab](../assets/starter.png)

Select **Read card**. Verify the name **Checklist assistant** and the URL `http://starter:4400/.well-known/agent-card.json`, then select **Connect Server**.

In **Playground**, send `Check order; Contact warehouse; Check order`. Expect **Checklist (2 items)** with *Check order* and *Contact warehouse* listed once each. Use the [quickstart](../quickstart.md) to check the call history.

### Enable the sample on an existing site

In `.env`, enable the `starter` profile with `COMPOSE_PROFILES=starter` and set `SHU_LANG=en`. Append these addresses to the corresponding comma-separated lists, preserving existing entries. Run `docker compose up -d --build --wait` and return to [Connect the sample service](#connect-the-sample-service).

| Setting | Address to append |
| --- | --- |
| `TRUSTED_AGENT_CARD_URLS` | `http://starter:4400/.well-known/agent-card.json` |
| `TRUSTED_AGENT_RPC_URLS` | `http://starter:4400/rpc` |

## Run the gateway only

Prepare a space identity, permissions and a service first. On a running site, use `docker compose stop web` to stop the console. For a staged installation, run `docker compose up -d --build --wait gateway` after generating the configuration. This starts `db`, `api` and `gateway`.

The home page returns HTTP 503 while the management API and health check stay available. With your space credentials, [read the catalog and gateway card](../reference/catalog.md), then [call the service](../reference/gateway.md). To restore the console, run `docker compose up -d --no-deps --build --wait web`, sign in and verify the call history.

Complete the [network setup](./network.md) and [cross-team trial](./operations.md#cross-team-trial) before opening the site to the team.
