# Settings: App Connector Extensions

Connect an account or a local vault so an agent can use it in Chat Mode and Build Mode. Start with one account and a read-only task.

## Connect your first account

1. Open **Settings > App Connector Extensions** and search for the app or the action you need.
2. Select the app. For a second account, add an instance and give it a recognizable name such as **Work** or **Personal**.
3. In **Setup**, follow the guide for that provider. Enable the account and save the settings. Keep tokens and client secrets in their dedicated fields. Never paste them into a chat or the notes field.
4. Open **Agent access**. Choose the owner and set each agent's permissions. Save your changes.
5. Select **Test connection**. A successful test checks the connection. Individual actions can still depend on provider permissions, access to a specific file or a paid plan.
6. In **Actions**, search for a task, inspect its required fields and copy an example prompt. Try a read first, such as “Use my Work GitHub account to list my repositories.”

## Sign-in and setup

- **OAuth** — Open the provider guide. If the provider requires an app registration, create it in that provider's developer console. Copy the exact callback address shown in Setup into the registration. Enter the client ID, any required client secret and the scopes needed for the actions you want. Choose **Save & connect** or **Connect OAuth** and finish signing in through your browser. Reconnect after changing scopes.
- **Tokens and keys** — Generate the required credential with the provider and use **Save secret**. For Trello, supply both the API key and token.
- **Obsidian** — Select your local vault folder. Use paths relative to that folder, such as `Projects/Next steps.md`. You can list notes in a folder, search filenames and append to an existing Markdown note. Linked files, hidden folders and paths outside the vault are blocked.
- **Email Triggers** — Enter the receiving webhook URL. The connection test checks configuration. **Send test event** sends a real request and may start the receiving workflow. Check that the event arrived before relying on it.

## Choose what each agent can do

The owner can read and must ask before making changes by default. Other agents start disabled. An explicit rule takes precedence over ownership.

| Setting | What the agent can do |
| --- | --- |
| Disabled | Cannot use this connection through the agent tools. |
| Read only | Run named read actions. |
| Ask before changes | Read directly and ask you to approve each change, deletion or send. |
| Custom | Run only the actions you select. Selected changes can run without further approval. |
| Full access | Run all named actions without further approval, within the provider's permissions. |

Generic API requests, where supported and permitted, always need confirmation. Check the account, destination and requested data before choosing **Allow once**. Cancel if the preview is incomplete or unexpected. Background tasks and subagents cannot approve changes for you. They can use actions that their own rules allow without a prompt.

Leave **Auto-bind tools** on for automatic discovery. If you switch it off, include the exact instance ID shown under **Agent access** in your request. When several accounts match, tell the agent which one to use.

## Review and troubleshoot

- **Activity** shows the last 50 agent attempts per account for this app session, including outcome and timing. It excludes message content, request arguments and Incognito activity. Actions taken in external apps can still appear in those apps.
- A successful verification expires after 30 minutes or when the connection changes. Test again if the status is unverified. For expired credentials, reconnect the account.
- If an agent cannot find an action, check the selected account, the agent's rule, Auto-bind and provider permissions. For OAuth errors, compare the registered callback address with the one in Setup, including its scheme, port and path.
- If a change or send times out, check the destination before trying again. Only transient failures of named reads are retried automatically by the connector.

## Related Sections

- [Automations](./automations.md)
- [Model & API settings](./model-api-settings.md)
