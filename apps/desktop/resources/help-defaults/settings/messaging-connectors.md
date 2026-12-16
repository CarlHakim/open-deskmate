# Settings: Messaging Connector Extensions

Connect a bot or messaging account to an agent. The **Access** tab controls which people and conversations can reach the agent. **Agent access** controls which actions each agent may take on your behalf. Review both before enabling an account.

## Connect your first account

1. Open **Settings > Messaging Connector Extensions** and select a service. Each service already has a first instance. Choose **Add connector** for a second bot, workspace or login.
2. Follow the service instructions in **Setup**. Give the account a clear label such as “Work”. Enter the bot token, provider credential or external bridge secret and click **Save token** or **Save secret**. Credentials are saved separately from the other settings.
3. Choose a **Receiving agent** or leave the default. **Auto-bind gateway routing** maintains a routing rule for the account. A more specific conversation rule can take priority. With auto-binding off, the receiving agent is still the fallback.
4. In **Access**, restrict incoming requests to the intended senders and conversations. Where available, **Discover** lists conversations the saved account can see. Choose each conversation to monitor or allow. Monitoring tells the connector where to look for messages. Access rules determine which messages it accepts.
5. Check **Agent access** and **Contacts**, then return to **Setup**. Switch on **Enable connector** and choose **Save changes**. **Test**, **Discover** and **Restart** use saved settings.
6. Click **Test** and check **Activity**. Send a command from a permitted account and verify the actual reply. A successful connection test alone cannot verify the entire delivery path.

## Control incoming messages

- **Telegram and Discord** support pairing, open DMs or disabled DMs. For pairing, verify the sender’s user ID through a trusted channel, add it to **Allowed DM user IDs** and save. Restrict group, server or channel access separately.
- For other services, **Open** applies any listed restrictions. **Allowlist only** requires permitted identities or conversations. **Disable direct messages** still allows shared conversations subject to the other rules. Where applicable, account, user and group or channel restrictions all apply.
- Enter one ID per line or separate them with commas. A conversation ID can be different from a user ID. In **Recently observed IDs**, verify an individual identity before adding it. Global recording in **Automations** and recording for this account must both be on. You can clear saved observations separately.
- In shared conversations, require a mention or command and use the configured command prefix. Check that the bot has permission to read and reply in that conversation.
- Only a direct message from an explicitly allowed user ID can answer an approval or question with an expiring, one-use code. For other conversations, respond in the desktop app.
- In **Advanced** for Telegram and Discord, **Receive attachments** lets explicitly allowed users send text, Markdown, JPEG and PNG files up to 3 MiB by direct message. This option is off by default.

## Choose what each agent can do

In **Agent access**, the receiving agent defaults to **Ask before changes**. Other agents start **Disabled**. Explicit choices override these defaults.

- **Read only** allows supported lookups without changing conversations.
- **Ask before changes** allows reads and requests approval for sending, editing, deleting and other changes.
- **Full access** allows the actions available to this connection, subject to service and destination restrictions.
- **Custom** allows only the actions you select. Checked changes can run without further approval. Review send and delete permissions carefully.

File, image and voice uploads always require approval. Media actions have a 1 MiB limit. Provider permissions and account capabilities can further limit available actions.

## Address a message by name

In **Contacts**, save a unique name, the recipient type and the exact destination ID. Choose **Direct message**, **Group** or **Channel** to match the service. Saved names still follow access rules. Keep **Default recipient** blank to choose a destination each time. Changing the selected contact clears the default so you can verify it again.

**Proactive notifications** can be off, limited to when you are away, or allowed at any time. Explicit requests still follow agent access, recipient restrictions and approval rules.

Open **Actions** to search the selected account’s capabilities. Expand an action for inputs and a sample prompt. Copy it into Chat Mode or Build Mode and replace the bracketed details. For example, with an account labelled “Work” and a saved contact called “Project team”, ask “Using my Work account, send ‘The preview is ready’ to Project team.” If several accounts match, specify the instance.

## What your agent can do

All 17 connectors can send text, send a question with numbered reply options, find permitted contacts and known conversations, and track delivery receipts. Interactive tasks can also schedule and cancel text messages. An accepted send means the service accepted the request. It does not confirm anyone read it.

The **Actions** tab shows the operations built into your saved connection. The agent sees the subset its permissions allow. The service can still decline a request if the account lacks access to a conversation or an API permission. Search scans a limited page of recent history. A conversation list may contain only people or rooms already seen by OpenDeskMate.

| Service | Additional built-in actions where the account permits them |
| --- | --- |
| Telegram | List channels, reply, forward, edit, delete, react and send files, images or voice recordings |
| Discord | List channels, read and search recent messages, reply, forward, edit, delete, react, upload files or images and download attachments |
| Slack | Find channels, read and search messages, follow threads, check unread messages, mark read, reply, edit, delete, react, upload and download attachments |
| Matrix | Find rooms, read and search messages, follow threads, mark read, reply, edit, redact, react, upload and download attachments |
| Mattermost | Find channels, read and search messages, follow threads, check unread messages, reply, edit, delete, react, upload and download attachments |
| Google Chat | Find spaces, read and search messages, follow threads, check unread messages, reply, edit, delete and react |
| Microsoft Teams | Find chats, read and search chat messages, check unread messages, edit, delete and react |
| WhatsApp Cloud | Reply, react and send files, images or voice recordings with a configured phone number ID |
| Signal | Reply and send files or images with a configured sender |
| BlueBubbles and iMessage | Read and search recent messages |
| Nextcloud Talk | Read and search recent messages, reply, edit, delete and mark read with a configured API server |
| LINE | Look up a contact or group |
| Nostr, Tlon, Zalo OA and Zalo User | Use the common actions above. Extra operations need a compatible external bridge. |

For a bridge service, only enable additional actions that your external bridge implements. A saved action name alone cannot add an API to a service. Check **Activity** for any rejected requests before trying again.

## Continue a conversation

Send follow-up messages normally. The same agent keeps one conversation for that account and chat or topic, even after you restart OpenDeskMate. Messages that arrive while the agent is busy wait their turn. If the model session is unavailable, OpenDeskMate can use the recent conversation from that task. Deleting the task starts a new conversation on the next message.

When an agent sends you a message from the desktop or a schedule, the next direct message can refer to the latest unanswered delivery. To discuss an older report, use **Reply** on that report. In groups, use **Reply** or the matching thread. Exact matching depends on the messaging service or bridge supplying the relevant IDs. Telegram can also include the original bot message in a reply. The chat uses its configured agent and does not inherit the private desktop conversation that triggered the send.

OpenDeskMate keeps a separate encrypted cache of delivered text, captions and attachment labels for up to seven days, with up to 12 deliveries per chat and 128 in total. Large messages may be shortened. Incognito sends are excluded. If Windows encryption is unavailable, this cache only lasts until the app closes. Normal chat history and delivery records are separate.

## Review deliveries and schedules

In **Activity**, review connection errors, recent deliveries, destination IDs, retries and scheduled messages. Refresh the list to check for changes. Confirm the outcome of an uncertain delivery before repeating it.

Schedules carry text only. Give a date, time and time zone when scheduling. OpenDeskMate must be running to send. An overdue message expires after 15 minutes. Changing account settings or credentials invalidates pending deliveries to avoid sending to the wrong destination. Cancel a pending message in **Activity**.

## Bridges and advanced settings

Some services use a built-in bridge and require a reachable HTTPS callback. Use the webhook path shown in **Setup**. Keep the rest of the local bridge private. Only provide an external bridge address or API address you trust. Generate a shared secret only for an external bridge you operate, then copy it to that bridge. Use provider-issued credentials for bots and provider APIs.

Use **Advanced** for connector-specific overrides. Enter one non-sensitive setting per line in `key=value` format. Put secrets in the dedicated credential or private fields. Leave a saved private value untouched to retain it, replace it to rotate it, or clear it and save to remove it. Keep tokens out of notes and prompts.

## Troubleshooting

- If no messages arrive, check whether the account is enabled, the correct agent is assigned, and the IDs, monitored conversations, command prefix and webhook are correct.
- If an action is missing, check **Actions**, the account’s service permissions and the requesting agent’s **Agent access**.
- If a connector task is running or queued, wait for it to finish before sending another command to the same agent and conversation. Reasoning models should send their final answer. If no answer arrives, check the selected model and the task in the desktop app.

## Related Sections

- [Automations](./automations.md)
- [Agents](./agents.md)
- [Activity Timeline And Recovery](../activity-timeline-and-recovery.md)
