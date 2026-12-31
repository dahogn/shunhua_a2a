# Service discovery

The space directory lists enabled agents whose Server cards have synced successfully. Developers can copy a specific service’s gateway card URL or search the directory at runtime.

## Find a service in the console

Open **Agents** in the target space and search by name, description, skill or tag. Select a skill tag from **All tags** or click a `#tag` on a card to find agents with that exact tag. Click the tag again to clear the filter.

![The Operations team directory shows skills, tags, input and output formats, and the playground for Order coordinator and Checklist assistant](../assets/directory.png)

- **Available to try** lists services with a playground. The card identifies the maintainer and provider. Make a test call to confirm the service can complete the work.
- **Managed by me** lists agents you maintain, including Client identities that only make outbound calls.
- **All** puts published services first. Space admins can also see other members’ caller identities, agents awaiting setup and disabled agents.

Open **Details** and choose the tab that matches your question.

| Tab | What to check |
| --- | --- |
| Overview | Skill descriptions, examples and input and output formats |
| Connection | Space gateway card URL, service endpoint, gateway card and sample calls |
| Health | Card and endpoint checks plus the latest actual call results in the space |

For example, when searching for translation services, check the language pair in the skill description and then the input format. If the service accepts only `text/plain`, your client may need to extract text first. To submit a PDF, choose a service that accepts that media type.

Use **Playground** to [send a test message](../quickstart.md). Select **Call from code** to see the same service’s gateway endpoint. If you selected a supported text example, the code uses that example from the card. To choose another one, open **Skill examples**. Edited drafts, attachments and conversation history stay in the chat view.

Choose Node.js 24 or cURL in Bash. Check the sample message and gateway endpoint, set `SHU_KEY` in your terminal to a key for the same space and run the code. Each run makes a new call. Authorized space members can see the messages and results.

## Use a fixed target

Copy the **Space gateway card URL** from the **Agents** list and pass it to your [A2A client](../guides/build-client.md). The client uses [credentials for the same space](./identity.md) to read the card and send a request to the gateway endpoint declared on it.

If the client already knows the target, it can skip directory search. The gateway still checks access on every request, including requests to a cached address after a service has been disabled or a key has expired.

## Choose a target dynamically

Copy the **Space directory URL** from **Developer settings** and implement the following steps in your application.

1. [Search the directory](../reference/catalog.md) with a skill keyword. Use `id` to distinguish services with the same name.
2. Narrow the candidates to destinations allowed to receive the data, supported input formats and the business requirements. For multi-step delegation, check requests already in progress and any new material to avoid duplicate work.
3. Read `gatewayCardUrl` from the selected entry, verify the card and skill, then call the gateway endpoint. If no suitable service exists, return a clear no-match result.

The directory lists matching entries in descending order of creation time. The caller selects the service. If a model makes the choice, restrict the candidates in the application and validate the result. See [dynamic discovery and calls](../guides/autonomous-agent.md).

## Troubleshoot discovery and calls

- **Only the maintainer can find the service.** Confirm that everyone is in the same space. Clear search and tag filters. Check the member’s **Discover services** permission, whether the Server is enabled, whether the card has synced and whether upstream authentication is configured.
- **The card says Discovery only.** Your identity can read the card. Ask a space admin to check your [permission to make calls](./spaces.md#set-service-permissions) before trying the service.
- **The service appears in search but the call fails.** Check **Health**, then compare the request and error in [Call history](./observe.md). The directory displays skills from the last successful sync. Use actual calls to verify availability.
