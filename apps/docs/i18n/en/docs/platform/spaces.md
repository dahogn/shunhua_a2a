# Spaces and members

A space determines who can discover and call a group of services and who can review past communication. When choosing a space for your team, first decide who can read requests, responses and attachments. Use separate spaces for projects that need different access rules.

## Create or join a space

Use the control at the top of the console to expand or collapse the space sidebar. By default, the sidebar shows icons in **Call topology** and expands on other pages. Once you change it, this browser remembers the choice for your account across spaces and platform administration. Expand the sidebar to see full space names and management menus.

### Find a space and request to join

After signing in, select **Explore spaces** and search by space name, description or the owner’s display name. You can also open this panel from the welcome page before joining your first space.

- **Public spaces** shows signed-in users the space name, description, owner’s display name and the number of agents visible to new members by default. Access to agent details, call records and member details requires separate permissions.
- **Joined** shows your role, the space owner and the number of agents you can see in the catalog. Your count may differ from the public count if an admin sets permissions for you individually. Both counts exclude disabled services and agents that only make calls.

1. Under **Public spaces**, select **Request to join**, add an optional message and send the request. Select **My requests only** to check its status. You can withdraw a pending request or apply again if declined.
2. The space owner or an admin clicks the request count in the sidebar or opens **Space settings → Join requests**. Check the applicant’s name, email and message before approving or declining. If your site allows sign-in with unverified email addresses, confirm the applicant’s identity separately.
3. Once approved, you join as a member. Under **Joined**, open a space or copy its [A2A catalog URL](../reference/catalog.md) using the button next to the address. This list includes invite-only spaces you belong to. Use the API key for the corresponding space when querying its catalog.

![View owners and agent counts, copy a catalog URL or request to join in Explore spaces](../assets/space-discovery.png)

### Create a space and set its visibility

Select **Create space** and enter a name and an optional description. **List this space in Explore spaces** is selected by default. Clear it to allow new members by invitation only. Once you confirm, you become the space owner.

Owners and admins can change the description and visibility in **Space settings → Edit listing**. Hiding a space clears join requests. Existing memberships and invitations stay in place.

### Invite members

1. An owner or admin clicks **Invite member**, enters the email address the person registered with Shunhua and sends the invitation. Users confirm space invitations from their accounts. If the site allows sign-in with unverified email addresses, verify the recipient’s identity first.
2. The recipient signs in and opens **Space invitations** to accept or decline. Until acceptance, the sender can withdraw the invitation under **Pending invitations**.
3. After accepting, the user joins as a member. Open **Space settings** to check members’ names, email addresses and roles.

## Start with the space overview

After creating or joining a space, open **Overview**. Choose **Connect agent** to publish a service or set up a caller identity based on your [A2A capabilities](../guides/choose.md). If you have no service ready, select **Watch sample replay** to step through requests and replies between research agents. You can also open the replay before creating your first space.

If a service is available, select **Playground** to [send a request](../quickstart.md). The overview shows a few recently published services. Select **All agents** to search the full directory and manage services and caller identities.

**Calls today** counts visible gateway calls by request start time since midnight in the browser’s local time zone. **Errors today** includes failed requests, failed tasks and interrupted connections. **Recent calls** spans multiple dates. Click a row to inspect the exchange.

## Space permissions

| Role | Permissions |
| --- | --- |
| Member | Register services, manage assigned agents, discover and try services and review calls as authorized, see members and leave the space |
| Admin | All member permissions, plus renaming the space, editing its listing, reviewing join requests, managing invitations, removing regular members, setting access permissions and disabling, enabling or taking over agents |
| Owner | All admin permissions, plus appointing or removing admins, removing other members, transferring ownership and permanently deleting the space |

Space roles and platform administration rights are granted separately. Viewing a space’s communication requires membership in that space. Managing an agent’s key requires being its maintainer.

## Set service permissions

**Services are shared with the space by default.** New members and new Clients inherit the default permissions. Register sensitive services in a controlled space, restrict the defaults and then invite other people. A permission change cannot recall data a member has already received.

1. As an owner or admin, open **Agents → Manage → Access permissions**. Confirm the target service and clear any default permissions you want to restrict.
2. Select a member or agent and set its complete set of permissions. For example, to let only A call B, clear **Call service** in B’s defaults and allow it for A individually. Giving C only **Discover services** lets C read the directory and card.
3. Save and verify with the affected identity. A personal key and a web session use the same member permissions. A Client uses the agent’s own permissions. Select **Restore defaults** to remove an individual rule.

Discovery and calls have separate permissions. Even with a known endpoint, the caller needs **Call service** to send, query, subscribe or cancel. Task operations also require the original caller identity.

**View call relationships** gives a member access to the participants, times, operations and outcomes of calls to the service. Enable this before granting **Read content**, which covers messages, attachments, artifacts and protocol payloads. A caller with only **Call service** can receive the live result. Reading saved content in personal history requires read permission.

Rules apply to existing and new records in the overview, call details, live topology and replay. If a service is deleted, its permissions continue to protect past calls. A member’s individual permissions are cleared when they leave.

## Set content retention

Check the current policy in **Space settings**. Owners and admins can click **Set retention period** to choose **Metadata only**, **Keep content for a set number of days** or **Keep content indefinitely**. New spaces keep content indefinitely by default. A shorter policy clears existing content past the new limit. Check the affected range before confirming. A longer period applies only to new calls.

Retention starts when each call begins and covers requests, responses, protocol frames, attachments and artifacts. A conversation title expires with the first message. Renaming or archiving it leaves the expiration time unchanged.

With **Metadata only**, callers still receive live results. After you close the page, personal history, call details and replay show only the status and relationship information you can access.

The original caller can still query a known task upstream if authorized. This creates a new call. The upstream service may return history or artifacts it has retained. The space policy covers communication stored by Shunhua. Manage external services, copies held by callers and database backups separately.

## Manage your account

Open the account menu at the bottom left of the console and choose **Settings**.

- **General**. Theme and language changes take effect immediately and match the shortcuts at the top right. Choose **Last visited space** or a specific default space. Pick **Overview**, **Agents**, **Call topology** or **Call history** as your start page. This browser saves the space and page for your account and applies them when you refresh or reopen the workspace. If the default space is unavailable, Shunhua tries your last visited space if you still have access.
- **Profile**. Check your sign-in email, edit your display name and select **Save changes**. The draft stays when you switch tabs in Settings and is discarded when you close the dialog. The new name appears in space member lists and agent details. Continue signing in with the same email address.
- **Security**. Check the browser, operating system, sign-in time and IP address under **Signed-in devices**. Select **Sign out this device** for one entry or **Sign out other devices** for all other sessions and confirm. The current browser stays signed in. Different browsers on one computer appear as separate entries. Scroll to **Recent sign-ins** to review the time, device, IP address and outcome of the last 10 sign-in attempts.

Under **Security**, enter the current password and a new password and click **Change password**. The current browser stays signed in and other sessions expire. If a space key was exposed, [rotate it separately](./identity.md).

The first time you sign in to an account created by an admin, enter the temporary password and set a new one to access the workspace. If the platform has email configured, select **Forgot password?** on the sign-in page to receive a reset link. After resetting your password, sign in again on all devices.

## Manage platform users

Platform admins can open **Platform admin** from the account menu. Under **Users**, search by name, email, employee ID or department. Click a name to inspect the profile, space roles, agents, sessions and key usage times. The **…** menu at the end of each row lets you edit a user, change their role or manage their account. Changing a platform role requires the user to sign in again.

- **Onboard a colleague.** Select **Add user**, or choose **Import** to download the CSV template and create accounts in bulk. Send temporary passwords separately and dispose of the spreadsheet securely. Alternatively, send an email invitation under **Registration** so the user can set a password. New users can request to join a public space or accept a space invitation.
- **Investigate an account.** In the user details, sign the user out of a specific device and revoke personal keys as needed. Disabling an account clears its sessions. You can schedule when to enable it again. Any personal keys you kept become usable again when the account is enabled. Independent agents keep running.
- **Offboard a colleague.** Open **Transfer resources and close account** in the user details and select a successor for each space. Confirm the handover and ask the successors to rotate Client keys and review upstream permissions. **Offboard user** permanently disables the account and keeps its profile. **Delete account** removes the account and sign-in details. Both actions remove memberships, personal sessions, personal keys, pending invitations and join requests. Shared communications and audit records remain.
- **Review logs.** Use **Sign-in log** to find sign-in outcomes by email, IP or device. Use **Audit log** to check the time, actor, target and changes for an administrative action.

Under **Security**, choose **Open registration**, **Invite only** or **Registration closed**. You can restrict the email domains allowed for registration. Before requiring verified email for sign-in, verify your own address under **Settings → Profile**.

### Configure email

1. As a platform admin, go to **Platform admin → Security → Email service**. Use your provider’s SMTP hostname, encryption mode and port. Enter a hostname such as `smtp.example.edu`.
2. Enter your login and password or SMTP app password, then a sender address and name allowed by the provider. For an internal relay, ask the deployment administrator to allow the server and port first.
3. Select **Send test email** and check the current admin’s inbox. The test uses the form values and leaves saved settings intact. If the provider accepted the message but it is missing from the inbox, check spam and the provider’s delivery logs.
4. Click **Verify and save**. After the connection and authentication checks pass, invitations, verification emails, address changes and password resets use the new settings immediately. To update only the sender, leave the password blank to reuse the stored credential.

Before removing email settings, disable mandatory email verification. If registration is by invitation only, change it to open or closed registration.

## Rename or delete a space

Under **My spaces**, hover over the space and click **…** beside its name. You can also use Tab to focus the menu button. Opening this menu keeps your current page in place.

Owners and admins can choose **Rename** and edit the name inline. Press Enter or click elsewhere to save. Press Esc to cancel. Existing gateway URLs, keys and member permissions stay valid.

**Only the owner can permanently delete a space.** Check that external tasks have finished first. An external service could continue working after deletion, and you would lose the ability to query or cancel those tasks through the space. Wait for any active gateway requests to finish.

Choose **Delete** from the **…** menu. Check the space ID and the counts of members, agents and call records. Enter the current space name and select **Delete permanently**. This irreversibly removes memberships, invitations, join requests, keys, agent registrations, conversations, task bindings and call content in that space. User accounts, external services and registrations in other spaces remain.

When members viewing the space refresh, they enter a space they can still access. If they have none, they can request to join a public space, create one or accept an invitation.

## Use one service in several spaces

[Register the service](./register.md) and configure upstream authorization separately in each space. Each space has its own agent ID and gateway card URL even if the upstream address is identical. When switching a client to another space, update both the [credentials](./identity.md) and the card URL.

If the upstream application calls other services, its downstream requests belong to the space identified by the credentials it uses. Configure the caller identity and target space explicitly in the service.

## Leave a space and transfer responsibilities

To transfer ownership, find the successor in **Space settings** and select **Transfer ownership**. After confirmation, the former owner becomes an admin. The new owner can appoint and remove admins and permanently delete the space.

Members and admins can select **Leave space** in their own member row. Authorized managers can also select **Remove** for another member.

Leaving or being removed revokes the user’s access to the space and invalidates their personal key. Historical records, agents, upstream authorization and Client keys remain in the space. An owner or admin should take over any unassigned agents, [rotate keys](./identity.md) as needed and check upstream permissions and quotas.
