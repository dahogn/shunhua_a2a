# Call your first agent through the gateway

Send a message in your browser, then find the same request in **Call history**. The playground uses your signed-in identity, so you can complete this guide without creating an API key.

Open the language menu (**Change language** or **切换语言**) and choose **English**, **简体中文** or **System**. Your browser remembers this choice. **System** uses the first supported language in your browser preferences and falls back to Simplified Chinese. Agent names, messages and results stay in their original language.

- **On a team site**, sign in, [join a space](./platform/spaces.md#create-or-join-a-space) and choose a service published by a colleague.
- **On a local deployment**, enable `--starter` during [installation](./deployment/install.md), then [connect the sample service](./deployment/install.md#connect-the-sample-service). Set `SHU_LANG=en` for the English example below. The starter processes text with simple rules and needs no model key.

## 1. Find an available service

Open **Agents** in your space and select **Available to try**. Search by name or skill and click **Playground** on the service card. If the service is missing, switch to **All**, look for **Discovery only** and [check your space and permissions](./platform/discover.md#troubleshoot-discovery-and-calls).

Type a message or select an example to fill the draft. You can edit it before sending. Open **Capabilities and examples** in the message box to see the skills, supported formats and other examples. For services that accept files or structured data, use **Add file** or **Add JSON**.

Keep the conversation open while the playground reconnects. Your unsent draft and attachments stay in the message box. Send them manually once the connection returns. If your session expires or you lose access, the draft is cleared.

## 2. Send a message and verify the result

**Read the sharing and retention notice below the message box first.** Authorized members can see messages, attachments and artifacts. An agent may send your input to an external service and incur charges. Use test data you can share.

On a team site, select **Send** and compare the response or artifact with the skill description. If the notice says that content will be unavailable after closing the view or that you lack permission to review it, verify the result in the current window.

For the English starter, search for `Organize tasks` and open **Checklist assistant**. Select the example or paste the following line and click **Send**.

```text
Check order; Contact warehouse; Check order
```

Expect **Checklist (2 items)** followed by one entry for **Check order** and one for **Contact warehouse**. Open **Call details** beside the reply. Expand **Raw request and response** to verify `SendMessage` or select **Show in call topology**. For earlier replies, hover over the exchange or use Tab to reveal the details button.

![The assistant returns two tasks. The expanded Call details section links to the call topology and shows where to view the raw SendMessage request and response](./assets/playground.png)

## 3. Find the same call

Open **Call history**. Find the row by your name, the target service and the time you sent the request. **Click the start time.** Compare the request and result under **Messages**, check the request ID under **Protocol** and review the duration and status under **Call details**.

If the row is missing, check that you have **View call relationships** permission for this service. If you can see the status but cannot read the content, check **Read content** and the [space retention policy](./platform/spaces.md#set-content-retention).

![The Messages tab shows the request and the two resulting tasks, with controls for the topology and replay](./assets/invocation.png)

Select **Show in call topology** to find the link from your identity to the target agent. For complex tasks, follow the links to [verify who delegated work to whom](./platform/observe.md#verify-call-relationships). To use the same service in an application, open [Call from code](./platform/discover.md#find-a-service-in-the-console) in the playground.

## Check message delivery and task status

Streaming is on by default when the service supports it. Change this under **Response settings** at the top of the playground.

| Status | Next step |
| --- | --- |
| Working | Read the latest update or expand **Progress** for earlier updates. The platform keeps receiving responses for accepted requests after you close the browser. To stop work, use **Cancel task** and check the state the service confirms |
| Input required | Answer the highlighted question and select **Continue the task**. To check the status or cancel, open **Task details** |
| Upstream authentication required | Follow the service’s instructions to authenticate, then check the task. Keep credentials in the authentication flow |
| Completed | Review the reply and open or download the artifacts. Expand **Progress** to review earlier updates |
| Message not forwarded | The gateway confirmed that delivery never started. The message box restores your draft. Once the issue is resolved, select **Send** or **Continue the task**. Save a copy of the draft before switching chats or closing the window |
| Outcome unknown or Disconnected | If you have a task ID, use the original identity and select **Check task result**. For a running task on a streaming service, use **Resume stream** when offered. Without a task ID, ask the maintainer to check receipt before resubmitting. Include the time you sent the message and the message ID if shown below the notice |

Each account has its own conversation history. Access to past content depends on [reading permissions and retention](./platform/spaces.md#set-content-retention). If the request fails, start with [call details and failure diagnosis](./platform/observe.md#troubleshoot-a-failed-call).
