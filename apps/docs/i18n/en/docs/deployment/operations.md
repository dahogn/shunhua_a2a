# Updates, backup and recovery

Keep a complete copy of the deployed source version, the original `.env` and a database backup. **Verify the project name and volume in the deployment directory before running any command.** For a gateway-only site, append `gateway` to commands that run `docker compose up` for the entire stack to keep the console stopped.

## Routine maintenance

| Goal | Action | Verification |
| --- | --- | --- |
| Check status | Run `docker compose ps` | Verify the project name, service health and ports. |
| Restart the gateway and API | Run `docker compose restart api gateway` | Wait for recovery, then open `/api/health`. |
| Change the site URL or code | [Back up](#backup), then follow the [update procedure](#update). | Check gateway cards. With the console enabled, also check sign-in, `/llms.txt` and `/docs/en/llms.txt`. |
| Change proxies, allowed addresses or limits | Apply the [network settings](./network.md). | Verify sign-in sources, card reads and service calls. |
| Pause all services | Run `docker compose stop`. | Containers and data stay in place. Run `docker compose up -d --wait` to resume. |

`docker compose down` removes containers and networks and keeps named volumes. **Adding `-v` deletes the database volume.** To investigate problems, run `docker compose logs --tail=100 api gateway` in a controlled terminal. Remove credentials, message content, personal information and internal addresses before sharing diagnostics.

## Backup

1. Record the source commit, images, project name, domains, configuration and certificates. Restrict new traffic, wait for active requests to finish and note task IDs with an uncertain outcome.
2. Store encrypted copies of the original `.env`, proxy configuration and certificate material in a restricted location. Database backups can contain accounts, sessions and message content. Encrypt them separately and apply your organization’s retention policy. External agent owners and workstation users are responsible for their own task stores and device keys.
3. Use **Bash or Windows cmd.exe** for binary redirection. Verify that the parent directory has restricted access and enough space. Choose a new archive name for each backup. Run the following commands one at a time to stop writes, create a [PostgreSQL 17 custom archive](https://www.postgresql.org/docs/17/app-pgdump.html) and list its contents.

```sh
docker compose stop gateway api
docker compose exec -T db pg_dump -U shunhua -d shunhua -Fc > ../shunhua.dump
docker compose exec -T db pg_restore --list < ../shunhua.dump
```

Check the exit status of every command, the archive contents, file size and checksum. Practice restoring into an isolated empty database regularly. If you are only backing up, run `docker compose up -d --wait` and [check the services](./install.md#check-the-services).

### Protect the original configuration

- `API_KEY_MASTER` decrypts personal, agent, upstream and email credentials. Restore the original master key that matches the backup.
- `BETTER_AUTH_SECRET` signs authentication data. Replacing it affects existing sessions.
- `POSTGRES_PASSWORD` initializes an empty volume. To rotate an existing database password, update the database role and application connection settings together.

## Update

1. Finish the backup and record unresolved tasks. Place the new source version in a fresh directory. Check the configuration and database major version. Plan a PostgreSQL major version upgrade separately.
2. Transfer the original `.env` securely to the new directory. Verify the project name and original data volume. Keep the previous directory and pre-update backup.
3. In the new directory, run `docker compose up -d --build --wait`. Database migrations run automatically before the API starts. Run `docker compose ps` and complete the [recovery checks](#verify-recovery) before reopening access.

If migration or startup fails, preserve the deployment and logs. [Restore](#restore-from-backup) the previous source, configuration and backup into a new volume, verify the restored site, then switch traffic. Allow only one deployment to process real requests during the cutover.

## Restore from backup

Use an isolated host, the source version matching the backup and the original `.env`. For a drill, restrict access to production agents and mail relays to isolate restored background tasks. If the drill runs on the same host, use a new directory. Change the project name and all three host ports. Check the public URLs, trusted proxies and target volume. Keep the original volume intact.

**Restore a trusted backup only into a fresh, empty database.** Start just the database and confirm the query returns `0`. If any tables exist, stop and check the target environment.

```sh
docker compose -f compose.private.yaml up -d --wait db
docker compose exec -T db psql -U shunhua -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'"
```

Verify the archive path in Bash or Windows cmd.exe and restore it [in a single transaction](https://www.postgresql.org/docs/17/app-pgrestore.html).

```sh
docker compose exec -T db pg_restore -U shunhua -d shunhua --exit-on-error --single-transaction < ../shunhua.dump
```

Run `docker compose up -d --build --wait` only after the restore succeeds. Keep client access restricted until you complete the checks below.

## Verify recovery

- **Site and authorization**. Check `/api/health` and the URLs in a [gateway card](../reference/catalog.md). With the console enabled, verify sign-in and the documentation index. Review account deactivations, permission revocations, session invalidations, key rotations and deletions made after the backup. Reapply them where necessary.
- **Credential decryption**. Ask a key holder to [reveal a pre-backup test key](../platform/identity.md#create-and-use-keys) privately in a controlled environment or call a test service that requires its original upstream token. Calling an anonymous sample with the original key verifies only authentication against the stored digest. If decryption fails, pause writes and verify the original `API_KEY_MASTER`.
- **Services and tasks**. Check calls with the original credentials and permissions. [Reconnect Connector using its original configuration](../guides/connector.md#disconnect-and-recover) and verify the agent ID. Restore the corresponding service’s task store. Query an existing task as the original caller and confirm other identities cannot read it. If the result is uncertain, confirm receipt first.
- **Visibility**. Verify that users with discovery access alone cannot call the service. Check that history, content and replay follow [service permissions](../platform/spaces.md#set-service-permissions) and [retention settings](../platform/spaces.md#set-content-retention).

## Cross-team trial

Use a demo space, temporary identities, [sample data](../examples/team.md) and two workstations with access to the same site. Ask a team new to Shunhua to follow the instructions independently.

1. Have the operator complete a [fresh installation](./install.md), set up the administrator and verify [both public endpoints](./network.md). One developer registers a service directly. Another shares a local service through Connector. Discover and call each target from a different machine. Verify the message ID, trace ID and reply. Then [call a colleague’s service from a local agent](../guides/connector.md#call-another-service-from-a-local-agent).
2. Grant a third member review access to both services as shown in the example. Check the call relationships. Interrupt a tunnel, follow [troubleshooting](../platform/observe.md#troubleshoot-a-failed-call) to verify delivery, then reconnect and check the identity and actual number of deliveries. The checklist assistant returns a message directly. To test task recovery, choose a service that returns a Task and check the original task ID, state and artifacts.
3. Complete a backup and an isolated restore using the steps above. Record the version, operating systems and network conditions. Once services and identities are ready, time each integration from submission of the Server configuration or execution of `shunhua connect` until another user receives the expected response. Record setup time, points of failure and reasons for retries separately. Remove sensitive information before sharing results.
