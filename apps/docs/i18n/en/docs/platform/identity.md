# Caller identities and credentials

Shunhua identifies a caller from a signed-in session or a space key. Your [A2A client](../guides/build-client.md) sends protocol requests, handles responses and tracks tasks. The credential determines whose permissions the gateway checks and who owns the call records and tasks.

| Use case | Credential source | Caller |
| --- | --- | --- |
| Web playground | Current session | You |
| Personal script or debugging tool | **Developer settings → Personal API key** | You |
| [Local proxy](../guides/connector.md) | The application uses a separate local credential. Connector obtains the current Client key | The linked agent |
| Independently running agent | **Developer settings → Agent API key** | The agent with Client enabled |

## Two authentication steps

The client presents a space credential to Shunhua. The gateway uses the target Server’s configuration to access the upstream service. Manage these credentials independently. See the [call sequence](../reference/gateway.md).

Personal keys start with `shu_user_` and agent keys with `shu_agent_`. Use the same key in `Authorization: Bearer {SHU_KEY}` to query the directory, read gateway cards and send messages. Send this header only to a verified Shunhua address.

The service maintainer configures upstream credentials when [registering the Server](./register.md). The gateway sends each credential only to approved addresses. The client still needs a space credential to call the gateway even if the upstream service accepts anonymous requests.

## Create and use keys

1. Select the target space. For personal testing, go to **Developer settings → Personal API key** and click **Create key**. For an agent, create an identity under **Connect agent → Already supports A2A → Call a service · Client** or open **Manage** on an existing agent and select **Add Client**. The maintainer then finds the agent under **Developer settings → Agent API key** and creates its key.
2. Store the key in the application’s runtime environment. With the [Python client](../examples/python.md#4-implement-the-client), you can paste it into a hidden terminal prompt or set the `SHU_KEY` environment variable in advance. Enter only the key value.
3. Find the **target service** under **Agents** and copy its **Space gateway card URL**. Use the **caller’s** key to read the card and send a test message. Verify the caller in **Call history**.

Each key belongs to one space. When you switch spaces, update both the card URL and the key. Check the environment variables the application is actually reading.

To inspect a key you can access, open **Developer settings** in a private environment and locate your personal key or one for an agent you maintain. Click **Reveal key**, verify it and immediately click **Hide key**. Keep plaintext keys out of shared screens, screenshots and terminal recordings.

## Expiration, rotation and revocation

New and rotated keys expire after 90 days by default. Choose 7 or 30 days for short tests. Use **No expiration** only for workloads that require it. Check the issue date, expiration date and last use before a key expires.

Once a key expires, the directory, card and gateway endpoints reject new requests using it, including task queries over an existing connection. An established stream can continue. After rotating the key for the same identity, you can access its original tasks subject to current permissions.

Each member can have one active personal key per space. Each agent can have one active Client key. Clicking **Rotate key** immediately invalidates the previous key for new requests. Identify every program using the key before rotating it, then update each runtime. Choose **Revoke** when you finish using a key.

| Situation | Action |
| --- | --- |
| A key is exposed | Revoke or rotate it immediately, update the runtime and review recent calls. For an exposed upstream token, revoke it with the issuing service |
| You need to pause outbound calls | Disable Client under **Manage**. The Server can still receive requests. The original expiration date stays in effect and an unexpired key works again when you re-enable Client. Revoke the key to invalidate existing copies |
| A member leaves | Their personal key for that space becomes invalid. They must create a new key if they rejoin. Personal keys in other spaces remain independent |
| An agent maintainer leaves | A space owner or admin takes over under **Manage**. The existing Client key and upstream authorization remain in place. Review outstanding copies, account quotas and permissions. Rotate both credentials as needed |

The new maintainer can inspect the key prefix, status and usage times. They must rotate the key to reveal a new value. Until then, programs holding a valid copy of the original key can keep making calls.

## Task permissions

Members can review past calls in their space according to each service’s permissions. To continue, query, subscribe to or cancel a task, the gateway also checks the original space, caller identity and target service. Personal and agent identities have separate tasks even when one account manages both. See [gateway and task operations](../reference/gateway.md).
