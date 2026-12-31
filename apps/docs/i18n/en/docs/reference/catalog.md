# Space catalog and gateway cards

Query Shunhua’s catalog API for services in the current space, then read the gateway card at the selected entry’s `gatewayCardUrl`. If you have the full card URL, you can fetch it directly.

The catalog is a Shunhua HTTP API. Gateway cards and subsequent calls follow [A2A 1.0](https://a2a-protocol.org/v1.0.0/specification/). For runnable examples, see the [catalog lookup script](../guides/autonomous-agent.md) and the [Python client](../examples/python.md#4-implement-the-client).

## Check the space and credentials

In **Explore spaces → Joined**, click the copy button next to the catalog URL for the space. You can also copy it from **Developer settings** in the current space. The examples use `https://shunhua.example.com` for the site, `team` for the space ID and `translator` for the agent ID. Use the URLs returned by the platform in your application.

Send the same HTTP header for all three GET requests. Replace the placeholder in braces with the caller’s [personal or agent key](../platform/identity.md).

```http
Authorization: Bearer {SHU_KEY}
```

| Request | Purpose | Successful response |
| --- | --- | --- |
| `GET /spaces/` | Check which space owns the key | An array of accessible spaces, each with `id` and `name` |
| `GET /spaces/{spaceId}/agents` | List or search discoverable services | An array of service summaries, or `[]` for no matches |
| `GET /spaces/{spaceId}/agents/{agentId}/.well-known/agent-card.json` | Fetch a service’s gateway card in this space | An Agent Card object |

Each key belongs to one space. [Discovery permission](../platform/spaces.md#set-service-permissions) controls catalog and card access. Check `canInvoke` when selecting a service. A value of `false` means the identity can discover the service but cannot call it. The gateway checks the current identity’s permissions on every call.

## Search for services

Use Bash with curl 7.76 or later. Turn off shell tracing and check that the URL belongs to a trusted site. Copy the **Space directory URL** from **Developer settings** into the `SHU_CATALOG` environment variable. Inject `SHU_KEY` through a secret manager or enter it at the prompt below.

```bash
read -rs -p 'Space key: ' SHU_KEY && printf '\n' && export SHU_KEY
```

The command below passes the authorization header through standard input. Replace `translate` with a skill ID or tag from a registered service, such as `checklist` for the [Checklist assistant](../guides/starter.md).

```bash
printf '%s\n' "Authorization: Bearer $SHU_KEY" | \
  curl -q --fail-with-body --no-location --globoff -H @- \
    --get --data-urlencode 'q=translate' "$SHU_CATALOG"
```

This sends the following HTTP request.

```http
GET /spaces/team/agents?q=translate HTTP/1.1
Host: shunhua.example.com
Authorization: Bearer {SHU_KEY}
```

The optional `q` parameter accepts one string of up to 128 characters. The catalog trims surrounding whitespace and matches substrings case-insensitively across the service name, description, skill IDs, skill names, skill descriptions and tags. Omit `q` or pass an empty string to list all enabled services with synced cards that the current identity can discover.

The response below shows a subset of the fields. The newest services appear first by creation time. The caller decides how closely each service matches the request.

```json
[
  {
    "id": "translator",
    "canInvoke": true,
    "name": "Text translation",
    "description": "Translate English text into Simplified Chinese.",
    "skills": ["English to Chinese"],
    "tags": ["translate", "en-zh"],
    "defaultInputModes": ["text/plain"],
    "defaultOutputModes": ["text/plain"],
    "gatewayCardUrl": "https://shunhua.example.com/spaces/team/agents/translator/.well-known/agent-card.json"
  }
]
```

Use `id` to distinguish services with the same name and keep the corresponding `gatewayCardUrl`. The catalog’s `skills` array lists skill names. Read the card for examples and supported formats per skill.

## Read the gateway card

Check that the selected `gatewayCardUrl` points to the expected site, space and target. Save it as `SHU_CARD_URL` and fetch the card with the same key.

```bash
printf '%s\n' "Authorization: Bearer $SHU_KEY" | \
  curl -q --fail-with-body --no-location --globoff -H @- "$SHU_CARD_URL"
```

A gateway card can expose these connection details.

```json
{
  "name": "Text translation",
  "supportedInterfaces": [
    {
      "protocolVersion": "1.0",
      "protocolBinding": "JSONRPC",
      "url": "https://shunhua.example.com/spaces/team/agents/translator/"
    },
    {
      "protocolVersion": "1.0",
      "protocolBinding": "HTTP+JSON",
      "url": "https://shunhua.example.com/spaces/team/agents/translator/rest"
    },
    {
      "protocolVersion": "1.0",
      "protocolBinding": "GRPC",
      "url": "https://grpc.example.com",
      "tenant": "team.translator"
    }
  ],
  "capabilities": {
    "streaming": false
  }
}
```

1. Read the skill’s input and output formats. If the skill omits either, use the corresponding card-level `defaultInputModes` or `defaultOutputModes`.
2. Select an interface by `protocolBinding`. Read `url` and `tenant` from that same entry. Verify the gateway, space and target before sending credentials.
3. Check `capabilities.streaming`. This example sets it to `false`, so use [SendMessage](./gateway.md#send-a-message). Use streaming operations only when it is explicitly `true`.

If a model selects a service, provide the candidate IDs, names and brief capability descriptions. Keep the mapping from IDs to URLs in your program and call the service from the current catalog results. Disabling a service or revoking a key leaves the URL in a saved card. The gateway still checks permission at access time.

## HTTP status codes

| Response | Meaning and next step |
| --- | --- |
| `200` with `[]` | The search succeeded with no matches. Clear the query, then check whether the service is published to this space. |
| `400` | Check for a repeated `q` parameter, an overlong value or a null character. |
| `401` | Check the Bearer header, key validity and whether the caller identity is enabled. |
| `403` | Use `GET /spaces/` to verify the key’s space. For a service call, also check permission to invoke the target. |
| `404` | The card URL is invalid, the target is unavailable or the caller lacks discovery permission. Query the catalog again as the same identity. |

If you see **Manage** in the console but cannot find the service from code, review the Server configuration in [Service discovery](../platform/discover.md). After you [call the gateway](./gateway.md), run `unset SHU_KEY` in the test terminal to clear the temporary credential.
