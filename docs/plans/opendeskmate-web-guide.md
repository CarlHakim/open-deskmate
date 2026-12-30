# OpenDeskMate Web preview

OpenDeskMate Web uses the agents, conversations, projects and model accounts on your Windows PC. The PC must be awake and running a version of OpenDeskMate that includes the preview. Your browser can disconnect while a task runs. Reopen the same address to check progress before sending anything again.

## Try it on this PC

1. Select **OpenDeskMate Web** in the Chat Mode sidebar or open **Settings → OpenDeskMate Web**. Select **Enable preview**. This changes browser access and leaves the network sharing setting alone.
2. Open the local link shown under the preview. With the usual gateway port the address is [http://127.0.0.1:18888/web/](http://127.0.0.1:18888/web/). The original WebChat page remains at the root address.
3. On the PC select **Pair a device**. Enter a recognisable name and the eight digits in the browser within three minutes.
4. Compare the six digits on the PC with those in that browser. Cancel an unexpected request or a different number. A new code invalidates the previous request.
5. Choose a profile, select the projects and customise permissions. Select **Approve device**. Pair each browser profile separately. A device expires after 90 days. The PC can revoke it earlier.

The browser cookie is the device identity. A private browser window, an installed web app, a different hostname or clearing site data can require pairing again. The original gateway password is separate. A paired browser cannot change its own grants.

## Where to find settings and history

| What you want to check | Where to look on the PC |
|---|---|
| Browser access, pairing, permissions and recent activity by device | **OpenDeskMate Web** in the Chat Mode sidebar or in Settings |
| The network address, port, Tailscale sharing or API credentials | **Settings → Gateway & Security → Network & access** |
| Connection problems and denied requests | **Settings → Gateway & Security → Diagnostics** and **Security log** |
| An external app starting a task | **Settings → Automations → Webhooks & triggers** for the endpoint and **Run history** for its outcome |
| A recurring task | **Settings → Automations → Schedules**. **Templates** opens an editable draft for a new schedule. |

Web and automation clients share the gateway. Port and bind address changes take effect after a restart. The displayed links continue to use the current port until then. Turn off Tailscale sharing before changing the port and review any saved addresses, webhook destinations and registered OAuth callbacks afterwards.

Run history starts with the selected agent. Choose **All agents** to see more, then filter by trigger, date, status or token count. The desktop keeps up to 50 runs per saved schedule and 500 recent webhook runs. Webhook recording starts with this update. Ordinary conversations and private chats stay out of these results. **Usage unreported** means no total was available. An **≈** marks an estimate.

## Choose a profile

| Profile | Starting access |
|---|---|
| Monitor | Read ordinary conversations and follow permitted tasks. Cannot send prompts or start work. |
| Chat | Adds prompting, attachments and conversation organisation. |
| Build | Adds Build tasks, file editing, project search, Git review, code checks, a project console and previews. |
| Trusted | Includes every remote permission and every project. Choose this only for a browser you trust with the entire PC. |

All paired browsers can see ordinary chats across agents. Choose specific Build projects when possible. Selecting an agent workspace includes its subfolders and new projects. **Build this project** needs the parent workspace to create a named folder. A device allowed to use one subfolder can work there without creating a sibling.

**Keep unrestricted PC execution off for ordinary phone access.** A shell or project script can act outside its working folder. Removing Git push from an unrestricted terminal cannot constrain a command typed into it. Unrestricted agents, delegation and schedules need additional grants. The PC still applies its own policy. A project editor can change code you run later. Review changes before running them on Windows.

Grant approvals, external delivery, token increases and unlimited Build spending only as needed. A device without approval can follow a paused task while you approve it from another authorised device. Keep model credentials, subscription sign-in and native Windows dialogs on the PC.

## Give an existing phone project tools

1. In Windows open **Settings → OpenDeskMate Web**. Choose **Access** next to the phone. There is no need to pair again. Save any open draft edits first.
2. If the device is on **Monitor**, select **Build**. The project list stays as you chose it. For one test project, clear **All projects, including new ones** and tick only that project. A whole agent workspace also shares its subfolders.
3. If you already customised a Build device on an older version, choose **Add project tools** to add the new inspection permission without resetting your other choices. File access is also required. Leave **Allow unrestricted PC execution** off and choose **Save permissions**.
4. On the phone open **Build → Tools**. Choose a tool and a project. Tap **…** in the project toolbar to see the full list again. On a larger screen, use the shield in the header. If an old page still shows the previous permissions, save open edits before refreshing it. Open **More → Device permissions** to check the effective access. Start a new run to use updated agent tools.

| Tool | What works within a shared project |
|---|---|
| Files | Find, read and edit allowed files. The agent can list folders and search for file names or text when the model and PC allow tools. |
| Preview | View and interact with a running preview. To see a standalone HTML file without running code, open the HTML preview and enter its project path. It disables scripts, external resources and links. |
| Git | Check the branch, commit and tracked changes compared with the staging area. Review staged or untracked files and make Git changes on Windows. The restricted view skips unsupported or oversized repositories and files. |
| Checks | Scan supported JavaScript, TypeScript, JSX and JSON for syntax errors. Check for merge markers and see the latest PC check statuses without raw logs. A limited scan never passes a build or replaces Windows tests. |
| Project console | Try `ls src`, `read package.json`, `find search text`, `git status` or `check`. The console routes these choices to read-only project operations. It cannot run other commands. |
| Harness Lab | The separate Lab permission allows viewing experiments. Running or changing experiments requires further permissions. |

The agent can also request project checks and Git status when the model and PC allow tools. The Build profile does not start project scripts, open a Windows shell, publish changes or raise spending limits. Use Windows for those tasks. Removing an unrelated permission such as sending external messages leaves the permitted project tools available. A device cannot increase its own permissions.

## Connect a tablet or phone

Start with the local check above. Use the remote HTTPS link displayed on the PC. A phone's localhost address points to the phone itself.

- **Private use**. Install Tailscale on the PC and the other device, connect both to your private network, then select **Serve** in **Settings → Gateway & Security → Network & access**. In **OpenDeskMate Web**, open the displayed HTTPS address ending in `/web/` or scan its QR code. The QR contains only the address. Pair a new browser separately. See [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve).
- **Public sign-in page**. Choose **Funnel** only if you intend to expose the entry page over the internet. This also exposes the existing gateway host, so review gateway credentials, automation endpoints and companion configuration first. A browser still needs device approval. See [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel).
- **No remote access**. Choose **Off** for Tailscale and keep the gateway bound to localhost. Do not forward the Windows port through a router or use an unencrypted LAN address for the preview. If HTTPS is already assigned to another service, resolve the conflict on the PC. OpenDeskMate will not reset unrelated Tailscale services.

On a phone use the bottom navigation. On a larger screen collapse the sidebar or choose a split workspace. Use **Settings → Install on this device** where supported. On iPhone and iPad open Safari and choose **Share → Add to Home Screen**. Pair from the installed app if it has separate storage. Use **Settings → Notifications** for private alerts while the page is running. For browsers that suspend or close the page, reopen **Inbox** to check what needs attention. There is no background push server.

If a previously working remote link disappears, refresh the gateway status on Windows. Check that Tailscale is connected and that its HTTPS route still points to this gateway. A stored address by itself does not mean the PC is online. Private access never switches to public access automatically.

Build previews use lighter images while you interact, then sharpen once the page settles. **Low bandwidth** skips the sharper image, defers message attachment downloads and slows preview refreshes. Use **Show attachments** to load an individual message's media. If camera, speech or notification permissions are unavailable, choose files manually, type in the composer or use Inbox.

## Continue across devices

Open the agent selector to see each agent’s name and desktop avatar. Chat Mode also uses the selected agent’s desktop chat background. To hide backgrounds in this browser, open **Settings** (or **More** on a phone) and turn off **Show chat background** below **Theme**. This applies to every agent in this browser and leaves your Windows settings and other devices unchanged. Build Mode keeps its plain workspace.

### Find and organise chats

- **Recent conversations** shows Chat Mode conversations for the selected agent. Telegram uses a paper plane. Other messaging services share a double chat bubble. The service name appears under the title, even when a status icon takes its place. The time on the right shows when the conversation was last active. Hover over it for the full date and time. Use **Build history** in Build Mode for previous builds.
- **Chat projects** groups conversations above the recent list. Use the folder-plus button to create a project, select a project to see its chats, and select it again to return to all chats. These groups are shared with Desktop. They do not create or share folders on your PC.
- Use **… → Move to project** beside a chat to choose a project, create one and move the chat in one step, or remove it from its current project. The same menu lets you pin, rename, open a separate window, archive or delete the chat. The browser may open a tab for **Open in window**. Organising conversations requires the **Organise and delete chats** permission.
- **Inbox** counts conversations that need your answer or approval across both modes for this agent. Reading a conversation does not resolve a pending request. Use the **Failed or interrupted** filter to review older problems.

- Choose an agent independently on each screen. Ordinary conversation history comes from the PC. The model picker shows names and IDs, including connected ChatGPT and Gemini subscriptions. Sign in on the PC. If your saved model becomes unavailable, choose a replacement or explicitly select the agent default. Search the sidebar or choose **Search inside messages**. Incognito starts fresh and stays out of shared history, search, shared drafts and alerts. It is not a way to undo file changes. Finish private work on the originating device.
- In an ordinary chat, open an answer's actions to reuse it, save it or review a message and recipient. Sending requires a configured permitted destination and explicit confirmation. Configure connectors on Windows. The maximum prompt length is 100,000 characters, or 32,000 for a live Build correction. New web attachments are limited to 24 MiB each. Temporary uploads expire after 24 hours unless still needed by a task. Project files created by Build stay in the workspace.
- A Build task uses one allowance across devices. **Fixed limit** pauses before a request could go over budget. **Automatic increase** adds the chosen amount when needed, up to your maximum. **Warn only** and **Unlimited** both let the task keep spending. Project and provider limits still apply. The PC must give the device permission to raise the allowance and a separate permission to remove the cap. Change defaults for future tasks in Windows.
- During a Build, use **Activity** to follow steps and subagents. A question, an action approval and a final work review are different decisions. Review the current prompt or check before acting. Stop applies to the selected run. A second device should refresh after a decision already made elsewhere.
- Select an approved project to inspect files, review changes, run checks or open the preview. The preview shows the local project. If Windows cannot confirm the listener belongs to the project, check it on the PC. To resolve a conflicting file edit, compare your unsaved draft with the changed file before saving. For conflicting prompts, keep your draft, review the newer turn, then decide what to submit.
- Ordinary drafts for existing conversations can sync while the PC runs. New-conversation and private drafts remain in the open page. Copy important unsent text before closing the page, changing access or restarting the PC. A lost connection never queues new prompts to send later.

## Turn an answer into a Build

1. For the saved answer, open **Build this project** on the message. For an edited chart or an older version, use the Build action inside its preview. Choose whether to include the answer's images and data. The PC does not download linked URLs.
2. Name a new folder under the agent's working folder. The source can be up to 4 MiB after extracting embedded images. The handoff can include up to eight supported assets totalling 12 MiB. Each PNG, JPEG, GIF or WebP has an additional limit of eight million encoded characters. JSON files can each be up to 4 MiB.
3. Check **Answer files** and edit the prompt. Replacing the whole prompt keeps the source attached. Removing that reference leaves the files on disk. Creating the project spends no model tokens. Press **Run** when ready.
4. The PC verifies the selected message and staged files again before starting. The reference belongs to this browser and project. It expires after 24 hours, on a permission change or revocation, or when the PC app quits. If it expires, inspect the existing project and select the needed files there, or create a fresh handoff under another name.

## Review a Build on another device

1. In a regular Build, inspect the proposed change, files and checks. Choose **Request approval** to leave that plan pending without starting the model.
2. On another authorised screen, open **Build plan awaiting review**, or open **Review Build plan** under OpenDeskMate Web on Windows. Check the project, agent, model, original request, attachment names, allowance and whether the agent can run unrestricted tools. The list of proposed files describes the plan. It does not confine a trusted command to those files.
3. Choose **Approve and run** or decline. The first valid decision wins. The original browser's permissions still apply. The reviewer needs access to the project, approval rights and permission for the spending and tools involved.
4. Plans expire after 15 minutes or a restart. Withdraw a pending plan before changing its request. If a reviewed file, model, allowance or device permission changes, check the project and submit a fresh plan. After a lost connection, check Build history before sending a replacement.

## More browser controls

- **Prompts and recipes**. Type `/actions`, `/recipe` or `/prompt` in the composer. Choose a template, fill in any fields and review it in the draft before sending. Desktop plugin commands and custom action pins stay on Windows.
- **Drafts for your agent**. In Prompts, open **Plan next jobs** and choose the conversation titles and statuses to include. In a work item, turn a checklist or note into a prompt. You can also prepare a Postcard draft from an answer. Edit the suggestion and add it to the composer. Sending it uses the usual chat context and model allowance. Check the result before saving or sharing it.
- **Schedules**. On a fully trusted device with permission to increase spending, describe a simple recurring job in English. Check the time zone, next run and agent. The local draft starts disabled. Review and save the job before enabling it. For more complex intervals, use the manual schedule editor.
- **Projects**. On a device with management access, open the selected workboard to manage columns and assignees, review workload and usage, and edit budgets. The budget editor shows UTC dates. A project spending limit and a Build task allowance are separate. Check both if a run pauses.
- **Scheduled messages**. In Settings, a trusted browser with Chat and send access can check deliveries by recipient. With approval rights it can cancel a pending message. A message already being sent cannot be recalled here. The separate Schedules section controls recurring agent jobs.
- **Background agents**. In Settings, filter by name, parent task or status. Review the current work in the parent task’s Activity panel. Closing an agent stops any remaining work in that session. Archiving a finished agent removes it from the usual list and can be reversed.
- **Files and runtime**. Copy or cut within one project, then paste into a folder. The browser checks that the original is unchanged. The limit is 1,000 entries and 24 MiB. Clearing runtime logs affects the entire agent and requires access to the whole workspace.
- **Git recovery**. Use **Recent Git history** or **List backup branches** on a trusted device. Review a restore on a clean branch. Restoring creates a safety branch. You can also review and discard one supported text file or drop a selected stash. Save a separate copy before discarding work. Avoid simultaneous edits during a Git operation. Use Changes & Git on Windows for unsupported files, large restores and conflicts that cannot be handled here.
- **Help library**. Search the included Windows manual under Settings. Some topics explain desktop-only features. The browser does not open files from your editable Windows Help folder.

## Work on a project

On a computer, select **Build Mode** and choose a shared project in the header. **Overview** shows recently opened files, recent Build tasks and the available project details. If the device has inspection permission, the overview can identify common technologies declared in the project's package manifest and show a limited Git review. Opening this view does not run scripts, start a model request or verify the build.

To pick up earlier work, select **Build history** next to **AI Build Operator**. On a phone, open **Chat** first. Search by title or project, filter by project or include archived chats. The current project's conversations appear first. Choose a chat to open its original project and load the most recent messages. Send your next instruction in that conversation to continue the Build.

The list contains summaries for the selected agent and accessible projects. Browsing the list or reloading a workspace does not fetch earlier Build messages. Opening a chat loads up to 60 messages at a time. Opening it alone does not run the agent. If a conversation only remains in Windows Build history, the device needs both Build and file access to open it. A missing or unshared project must be restored or shared on the PC first.

- Use the left rail to open conversations, project files, search, Git, activity, saved prompts, Harness Lab, Inbox or settings. Drag the dividers to resize panels, or focus a divider and press an arrow key. **Compact layout** reduces spacing. **Focus** gives the conversation more room.
- In **Explorer**, expand folders, search, right-click a row or press and hold on touchscreens. Use the menu for uploads and ZIP operations. Moving a file by dragging still requires confirmation. Permission to view a project does not grant permission to edit it.
- The **Editor** supports multiple tabs, line numbers, code folding, find and replace, comparisons and a plain-text fallback. Select text and choose an AI action to add it to the prompt. Review it before sending. Save your changes before leaving the page. Unsaved tabs stay in browser memory while you change tools and are scoped to this project and permission set. They do not survive a page reload or sign-out.
- Select **Split** to see editor and preview together. Select it again to return to the editor. Expand either pane for a larger view. The developer panel underneath can show the project console or terminal, logs, problems, changes, Git, checks, activity and Harness Lab. A lock explains which permission is missing. **Problems** distinguishes the local file scan from the most recent checks run on Windows.
- On a phone, use **Chat**, **Files**, **Preview**, **Checks** and **More** along the bottom of an open project. Swipe across unused space to move between permitted views. Swipe gestures leave code, forms and scrollable content alone. Turn a wide phone sideways for **Split**. A tablet keeps the operator beside the project and stacks split panes when needed. The layout and last selected project are remembered on this device. Removed projects cannot be reopened using a saved preference.
- Use the activity filter beside **AI Build Operator** to change how much agent activity is visible for the selected agent. The model's answers, your prompts and recorded file edits remain accessible. Selecting a suggested task prepares a draft for review.
- **Review changes** opens the recorded edits. When a full Git review supplies line totals, the counts reflect the whole file at that review and may include other people's edits. A restricted project review cannot supply those counts. The status bar marks file scans as outdated after a recorded edit. Run **Check project files** again to refresh the results.

- **Workboard** lets you update a checklist and add steps. With approval rights, you can link a manual item to a conversation on the same board. A fully trusted device can recheck existing evidence. Review acceptance criteria, change an existing link or edit the wording of an existing step on the PC.
- **Prompts** lets you create, rename and remove custom categories. Choose where to move the prompts before removing a category. If another device changed the library, reopen the current version before making changes.
- In **Preview**, choose **Options** for screen dimensions, runtime settings and available commands. With input permission, use **Fit** to scroll the project with the mouse wheel or a vertical swipe. When zoomed in, scroll to move around the image. Use the arrow buttons to scroll the project without changing zoom. The preview updates faster while you interact and slows down when idle. **Low bandwidth** reduces image quality and refresh frequency.
- **Preview** can capture the visible area or a full page. Use the visible area if the page is too large. Highlight a region, add notes and save the PNG on your device. Compare two captures of the same size with the slider. The screenshot stays in your browser unless you download it or explicitly attach it. Attaching uploads it to the PC and prepares a chat draft. It does not submit a model request.
- **Terminal** can show two sessions side by side. Each has its own draft. Check which pane is active before sending input or interrupting a process. Other devices cannot take over that terminal.

## Recovery and fallback

**A lost response** can mean the PC already received the action. Leave the tab open. For up to four minutes it checks for the original result using a receipt, without sending the action again. **Stop checking** ends the lookup and leaves the work running on the PC. A new message typed offline stays unsent. Clicks in a live preview are never replayed.

The PC keeps recent results in memory for up to five minutes. A restart, access change or a busy PC can make a result unavailable sooner. Check the task, current file, delivery status or Git history before submitting anything again. After restart the PC can still reject the old action ID even if the result is gone. Sending a new request creates a new ID.

**A lost device** can be disconnected under **Settings → OpenDeskMate Web → Revoke**. Use **Access** to edit only one device. The device activity list shows recent actions. Revocation cannot recall downloads, messages already delivered or changes already made on the PC.

**Return to local WebChat** by choosing **Disable and revoke all**, setting remote access to **Off** and reloading the original local page. This preserves project files, desktop history and running work. Re-enabling requires fresh pairing. Remote legacy browser sign-in stays disabled after the first opt-in. During preview, classic WebChat on the PC requires an unrestricted, fully paired browser plus any existing gateway authentication. HTTP automation clients should use a configured gateway password or token. Camera companion pairing remains separate.

Browser-only prompts can be imported from the previous WebChat origin through the prompt library. Check conflicting copies before removing an original. Browsers cannot read local data from another hostname. Keep that old address available until the transfer has been verified.

See the [implementation plan](opendeskmate-web.md), [capability inventory](opendeskmate-web-inventory.md) and [verification record](opendeskmate-web-verification.md) for scope and known limitations.
