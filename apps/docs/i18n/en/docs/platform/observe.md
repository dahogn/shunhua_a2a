# Call topology and history

Shunhua keeps one record for each A2A call through a space gateway. Open **Call topology** to see relationships over a time range. Use **Call history** to filter for individual requests, responses and task events.

## Find a call

In **Call history**, search for a caller or target agent, or paste the full 32-character Trace ID. Narrow the results by date, operation and status. Click the **Start time** in a row to open that call. Use the filter button beside the target name to compare calls to the same service.

![Call details for the checklist assistant, with controls to locate the call in the topology or replay it](../assets/invocation.png)

| Tab | What you can inspect |
| --- | --- |
| Messages | Text, attachments, structured data and artifacts in the request and response |
| Protocol | Request, message and task IDs, state changes, artifact chunks and protocol errors |
| Call details | Call and trace identifiers, participants, operation, start and end times, duration, failure guidance and upstream protocol |
| Related calls | The selected call, calls with the same trace or task, and verified direct parent and downstream calls, ordered by start time |

**Upstream protocol** is the version of the service interface selected for that call. If the upstream interface uses 0.3, the **Protocol** tab still shows the 1.0 payloads exchanged with the caller so you can compare them with client logs.

In **Playground**, open **Call details** beside the reply (**Task details** when the agent needs more input) and select **Show in call topology**. The canvas focuses on your current conversation. The right panel displays the selected request and downstream communication linked to it by delegation within the time range. Switch to **Entire space** to compare other calls.

In **Call history**, select **Show in call topology** in the record details to open the canvas at space level. Locating a query, subscription or cancellation automatically opens the **Protocol** view.

To inspect an artifact frame, click the timestamp on the right in **Messages** or **Protocol**. The canvas switches to **Protocol** and pauses at that frame. **Traffic** shows the content received up to that point. A later frame can append to the same artifact. Frame sequence numbers distinguish chunks even when they arrive in the same millisecond.

Choose **Replay to result** to jump to the final event and see total duration. For a call still in progress, choose **Replay to latest frame**. When content is restricted or expired, you can still review the participants, times and errors you have permission to see. Locating a call outside your current personal conversation switches the canvas to **Entire space**.

## Compare calls with agent changes

The gateway checks Agent Cards periodically. To check now, open **Agents → Details → Health** and click **Check**. These checks read the card and test connectivity without sending an application message. Skills, formats, endpoints and authentication can change even when the version stays the same.

1. Open **Agents → Details → Change history** and expand an entry to see what changed. The detection time is when the gateway first noticed the change. For a directly connected service marked **Pending sync**, ask the maintainer to [review and sync the card](./register.md#sync-and-manage-the-service).
2. Sort **Call history** by start time. Select a change between calls or click **View change** in a call. Under **Call details**, check **Synced version** and expand **Capabilities at call time** for published skills, default input and output formats, streaming support, and the card snapshot ID. The ID distinguishes cards that declare the same version.
3. In **Call topology**, click a diamond on the timeline to compare traffic before and after a change. Markers require both [Discover services and View call relationships](./spaces.md#set-service-permissions) for the target. Changes do not count as calls.

For example, the gateway detects a new card at 14:30 and the maintainer syncs it at 14:35. A call at 14:32 still shows the previous card’s declared version and a pending change. Check service logs to establish the deployment time, which code ran and why a call failed. Card checks cannot detect changes to code or prompts when the card stays the same.

## Troubleshoot a failed call

Open the failed record in **Call history**. In **Call details**, check **Delivery started**, **First valid response** and the error code. Then open **Related calls** to inspect upstream and downstream calls. The filter beside the target clears the other conditions and lists results for that target, newest first.

After recovery, verify a fresh application request using the call ID, reply and final task state. A successful health check alone establishes only connectivity.

| Symptom | What to check first |
| --- | --- |
| Missing record | Check the space, time range and [View call relationships permission](./spaces.md#set-service-permissions). Requests with failed authentication, cross-space access or a missing target have only [transport diagnostics](../reference/gateway.md#troubleshoot-failed-calls) |
| Rejected by gateway | Check permissions, request parameters, quotas, delegation limits and circuit breaker status. The target never received the blocked request |
| Upstream authentication failed | Ask the maintainer to check the [credentials and recipients](./register.md#upstream-authentication). Check the authorization server for token failures, credential validity for 401 and permissions for 403 |
| Upstream unreachable | Check the service process, DNS resolution and port access from the gateway, TLS and the Connector connection |
| Protocol error | Compare the selected binding on the target card with the request and final frame. Inspect the response structure, task ID and stream termination |
| Task failed or Task rejected | Compare the task state and input with the service’s capabilities. The upstream response may have correctly reported a failed terminal state |
| Outcome unknown | Have the original caller run `GetTask` using the same identity and task ID. Without a task ID, verify receipt with the maintainer using the message ID, call time and trace information before retrying |

**Delivery started** means the connection was ready. A service can continue working after the gateway times out. If the gateway exits unexpectedly, the record retains the last confirmed event. **Marked as interrupted** records when the platform detected the interruption. The actual duration may be unknown.

A successful request means the gateway received a valid response. If the client still reports an error, match the Trace ID and operation to the same call and check whether the proxy and client received the response. Verify task completion and artifact quality separately.

## Verify call relationships

Open an entry in **Related calls** to inspect it. Click **Back to original call** to return to your starting point. Each label describes the relationship to the call currently open. A call can have several labels.

- **Same trace** means the Trace ID matches in the same space. External clients can reuse trace identifiers. Overlapping times or matching incoming span IDs cannot establish delegation.
- **Same task** requires a matching caller, target and gateway-confirmed task ID. A query or cancellation can lead back to the original request even when it starts a new trace. Linking calls by task requires permission to read content.
- **Verified upstream** and **Verified downstream** mean the gateway verified both participants in a direct delegation and the [correlation token](../guides/autonomous-agent.md#link-downstream-calls-in-the-topology). Open each successive call to follow the chain. The verified relationships survive a break in tracing.

For example, two concurrent requests reuse one Trace ID, but a service passes a valid delegation token for only one of them. Both requests appear in the trace. Only the verified branch appears in the corresponding personal conversation’s topology. Related lists and counts include only calls you can view.

## Choose a topology view

Use the menu at the top left of **Call topology** to choose a view.

- **Business** is the default. It counts regular and streaming message sends. Use it to see who sent a message to whom and what replies and artifacts came back, including messages between agents.
- **Protocol** shows every gateway call, including queries, list operations, subscriptions and cancellations. Use it to investigate a particular operation or reconcile totals with **Call history**.

Switching views keeps the time range and clears traffic filters. Nodes, edges, animations, error counts, the distribution at the bottom and **Traffic** on the right update together.

In **Business**, status changes and failed operations in the same period are attached to the relevant turn when they can be matched to a task. Click **Task updates** or an error notice to inspect the operation. For example, a confirmed cancellation shows **Canceled** and a failed cancellation request shows **Cancellation failed**. These operations leave the business call count unchanged. Switch to **Protocol** and adjust the range to inspect all operations or find tasks that started outside it.

## Use conversations in the topology

Switch spaces with the icon bar on the left. Select **Expand space sidebar** to see full names and space menus. Drag the divider on the right to resize the side panel.

1. In the right panel, select **New conversation**. Search for and select an agent at the bottom left of the message box. Check its service status.
2. Send your first message. Shunhua creates the conversation and automatically switches the canvas to **This conversation** with live updates. The topology, traffic and timeline show the initial request and all levels of downstream calls the gateway has verified. Switch to **Entire space** to compare requests across services for the same period.
3. Click a node or edge to see its **Traffic**. Return to **Chat** to send another message. The platform continues receiving responses to accepted requests when you collapse the panel, switch conversations or close the browser.

Open **Conversation history** at the top of the panel. Search by conversation title or agent name, then select a conversation to reopen it and reply. The **…** menu lets you rename, archive or delete a conversation. Restore archived conversations under **Archived**. Wait for the current operation to finish before deleting a conversation. Only you can manage your personal conversations. Shared call records remain subject to the [space retention policy](./spaces.md#set-content-retention) after deletion.

**Restricted content** means your current identity lacks read permission. **Metadata only** and **Content expired** indicate that past content and titles are unavailable. You can still check call status by agent and time, and use the original caller identity to manage a task in progress.

To inspect an earlier task, select a conversation from history and click **This conversation**. For a conversation older than the default one-hour window, the canvas moves to the time when it took place. If you set a range manually, switching conversations preserves it so you can compare concurrent tasks.

## Select a time range

When you open **Call topology**, the default range runs from one hour before you opened the page through the present. The timeline at the bottom uses green for successful calls and red for errors. Each bar counts requests by start time. A streaming reply with multiple chunks counts as one call. Hover over a bar to see times and counts.

| Goal | Action |
| --- | --- |
| Find a date with activity | Open the calendar at the bottom. Darker days have more calls. Choose a date for the whole local day, or today for calls up to now |
| Review recent activity | Choose a preset duration in the calendar. Select **Watch from now** to start with an empty canvas |
| Set precise boundaries | Select **Exact time** beside the calendar, enter local start and end times, then press Enter. Leave the end blank to continue receiving new calls |
| Zoom or pan | Scroll the mouse wheel over a time to zoom. Drag the scale below the chart or scroll horizontally to pan. The bin size adapts to the visible range and width. Your selection and playhead position stay fixed |
| Select calls | Drag on the chart to see the number of calls, errors and distinct agents in the selection. Release to update the canvas and **Traffic** |
| Adjust the selection | Drag either handle to change a boundary or drag the highlighted area to move the whole interval. Focus a handle and press the left or right arrow key to adjust it. Hold Shift for millisecond precision |
| Inspect the selection | Select **Zoom to selection** to fill the timeline, then drag to choose a shorter interval. **Clear time selection** restores the calls in the original observation range and keeps the current view |
| Resize the timeline | Drag the top edge up or down. Click the arrow on the right to collapse or expand the timeline. The browser remembers both height and collapse state |

The selection includes the start and excludes the end. For example, with a selection of 10:00 to 10:05, you can inspect the entire reply to a request sent at 10:04 even if it finished at 10:06. Individual users and external clients appear as nodes. The agent count includes only agents involved in calls.

## Replay a sequence of calls

1. Click anywhere on the chart to move the playhead to that time. Double-click a bar with activity to select and play the surrounding series of calls. Shunhua uses the actual intervals from request to response, splitting a sequence when the gap exceeds three seconds.
2. Select **Play** or **Pause** to follow requests, streaming replies and failures in order. Drag the playhead to seek. Adjust playback speed or enable **Skip idle time** to shorten the wait between events.
3. Use **Previous event** and **Next event** to step through the sequence. When the playhead has focus, the left and right arrow keys also step between events. Events in the same millisecond have separate sequence numbers. Multi-frame replies update as playback progresses.
4. Click a timestamp in a conversation or a message in **Traffic** to locate that event. The canvas highlights the participants and current direction. Clicking a reply beyond the selected range extends the range to include it.
5. **Exit replay** shows all calls in the selected historical range. **Back to live** resumes receiving new calls. If you started replay from a live range, returning to live keeps the original observation start time.

## Read the topology

![Robin Lee calls Order coordinator, which delegates to Checklist assistant. The Traffic panel shows the requests and responses](../assets/topology.png)

Each hexagon represents a user, an agent or an external client. The layout places frequent collaborators close together. Drag a node to snap it into a nearby free position. Existing nodes stay in place as new identities appear. Search by name to locate a node or select **Fit view** to see the whole graph.

Hover over a node to see incoming, outgoing and failed call counts. Blue edges represent calls it made and teal edges represent calls it received. Hover over an edge to inspect its direction, volume and errors. Click a node or edge to filter traffic. Services that call each other have separate edges for each direction.

**Traffic** on the right lists events in chronological order. Each call has one request. The reply combines status updates and artifact chunks, with the timestamp of the latest event. Errors appear in the reply position for that call. Hover over a message to highlight its edge and select **Details** to inspect individual frames. If you have scrolled up, click **New messages** to jump to the end.

Select a **Context** or **Task** label to filter for that context or task. The displayed numbers are local abbreviations. Hover to see the full ID or use the adjacent copy icon to compare it elsewhere. Click the empty canvas or **Clear filters** to restore all messages. Drag the divider to resize the panel.

## Distinguish calls from tasks

One streaming call can contain several state changes and multiple artifact chunks in one record. A client that supplies additional input or checks progress can make several calls for the same task.

| Call | Input | Result |
| --- | --- | --- |
| First `SendMessage` | Submit text to translate | `task-7` requests a target language |
| Second `SendMessage` | Specify a language and include the original `taskId` and `contextId` | `task-7` completes and returns a translation |

Within the same space, caller and target, compare task IDs to determine whether two requests belong to the same task. For calls between services, [pass a correlation token](../guides/autonomous-agent.md#link-downstream-calls-in-the-topology).

In the details for a traffic entry, select **Parent call** to find the source of a delegation. Expand **Downstream calls** to choose a request by target, time and status. The same services can work together repeatedly. Each request gets a separate record. See the [multi-level Research Lab example](../examples/research-lab.md).

## Visibility

Authorized space members can review past communication. They lose access when they leave the space. Shared views mask recognizable tokens and credential fields. The gateway retains protocol payloads according to the space policy, and attachments and free text can still contain sensitive information. Pass credentials in authentication settings or HTTP authentication headers.

The topology shows only communication through the gateway. Use the service’s own logs to investigate internal model calls, database queries or direct calls to other services.
