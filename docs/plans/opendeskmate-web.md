# OpenDeskMate Web

Use Chat Mode and Build Mode from a computer, tablet or phone while OpenDeskMate runs on the Windows PC. Start a project on the desktop, check it from a phone, then continue on a tablet without losing work or starting a second run.

**Keep WebChat at its current address until all six stages pass.** The owner can test the new interface separately. The Windows desktop keeps working with web access turned off.

The [preview guide](opendeskmate-web-guide.md) explains how to pair a browser and return to local WebChat. The [action inventory](opendeskmate-web-inventory.md) records current coverage and the [verification record](opendeskmate-web-verification.md) lists the remaining acceptance checks.

## In scope

Keep all current Windows desktop features, existing WebChat functions, conversations, settings and projects. Check desktop behaviour at every stage. Design for touch, keyboard and mouse from the start.

1. **Shared foundation.** Share the interface and task controls. Pair devices, limit permissions, isolate Incognito chats and restore live updates after a disconnect. Keep credentials and execution on the PC.
2. **Chat Mode.** Bring over the sidebar, agents, models, memory, projects, prompts, recipes, schedules, connectors, questions and approvals. Fix long prompts, deletion, device selection and notification behaviour.
3. **Interactive answers.** Support the desktop answer formats, actions, previews, exports, downloads and “Build this project” handoff.
4. **AI Build Operator.** Support project selection, task planning, steering, token limits, progress, subagents, recovery, review and completion across devices.
5. **Development tools.** Provide file editing, live previews, screenshots, runtime controls, checks, logs, terminal, Git, safe undo and Harness Lab within each device’s permissions.
6. **Remote and mobile use.** Adapt layouts for each screen size. Include browser installation, notifications, camera uploads, shared drafts, connection and PC status, low bandwidth mode and device management.

## Access and pairing

**Each Windows installation serves one owner and their paired devices.** The owner can pair a computer, tablet or phone, set its permissions and revoke it independently. There are no guest accounts or invitations for other people.

**The PC runs the work.** For remote access, the PC must be awake with OpenDeskMate running. The desktop must still work when remote access is off. A network connection alone never authorises a browser.

**Proposed pairing flow.** The PC shows a short-lived, single-use QR code or pairing code. The owner checks the device name on the PC, grants access and can revoke it later. Revoking one device must end its live access without stopping work on the PC or signing out other devices.

**Support both remote connection methods.** When the owner enables remote access, offer private Tailscale Serve by default. Allow the owner to enable Tailscale Funnel separately for access from a paired browser without installing Tailscale on that device. Never switch to public access automatically if the private connection fails.

The [existing Windows gateway](../../apps/desktop/src/main/services/tailscale.ts) supports both routes. Guide the owner through Tailscale setup on the PC, show which address is active and explain who can reach it. Preserve existing desktop settings and unrelated services on the PC.

| Away from home | What the owner needs on a phone | Who can reach the sign-in page |
|---|---|---|
| [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) | Tailscale connected to the owner's private network and a paired browser | Devices allowed on the private network |
| [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel) | A paired browser, with Tailscale running on the PC | Anyone with the internet address can reach the entry page. Only the owner's paired devices may use the app. |

**Checks for the first stage.** Two paired devices can follow the same ordinary task and keep different agents selected. An unpaired browser receives no history. Incognito messages stay in the session that created them, including after reconnecting.

## Device permissions

**Choose a profile, then customise it per device.** Show the owner the effective permissions for each paired device on the Windows PC. A change to one device must leave the others unchanged.

| Starting profile | What the owner can do |
|---|---|
| Monitor | View authorised conversations and progress without starting work or spending tokens. |
| Chat | Also send prompts and attach files. External sends are optional. |
| Build | Also start and steer builds and edit approved projects. Choose which sensitive actions to enable. |
| Trusted | Start with all remote controls available, subject to desktop policy. Turn off individual permissions as needed. |

**Separate sensitive actions.** Let the owner control project execution and checks, interactive terminal access, Git pushes, external messages and token allowance increases independently. Permission to request a change does not automatically grant the right to approve it. A device cannot grant itself more access.

**Enforce permissions on the PC.** Apply the device’s limits to direct actions, agent tools, follow-ups and subagents. Test that a device without permission to run commands cannot use an agent or a project script to bypass that limit. Keep the desktop’s existing rules in force.

**Keep permissions tied to the action.** Watching a task from a trusted device never increases its rights. Check a correction against the device sending it, even when the desktop started the task. If a separate approval is needed, show exactly which action it would allow. Revocation ends access and invalidates pending device commands. Keep accepted work on the PC within its existing limits.

**Budget checks apply across devices.** Use the [desktop budget checks](../../apps/desktop/src/main/runtime/desktop-agent-engine.ts) for new tasks and follow-ups. A Build task and its subagents share the same token allowance after switching devices. Reconnecting must never repeat a chargeable request.

## Working across devices

**Seamless shared control.** The desktop and authorised browsers can follow and control the same live task without a handover. Every action still requires the device’s permission. Each screen keeps its own selected agent, conversation and layout.

**Handle conflicts once.** The PC accepts the first valid action. If another device submits a conflicting prompt, refresh its view and keep the prompt as an editable draft. Never queue that prompt or cancel a newer turn silently. Keep intentional corrections to a running build available.

For example, the owner could allow a phone to raise a Build allowance and resume the same task once, while keeping Git pushes restricted to the PC. A second response from another device should show that the request has already been handled.

**Protect file edits.** If the PC, an agent or another device has changed a file since it was opened, keep the current file and the unsaved draft. Show both versions for review before replacing anything. The [current file writer](../../apps/desktop/src/main/services/build-mode/file-service.ts) needs a check against the version originally opened.

**Recover after a disconnect.** If a phone loses signal, the task continues on the PC under its existing limits and approval rules. When the phone reconnects, restore missed progress and outstanding questions. If the PC already accepted a request but the reply was lost, show the original result without running it again.

**Verify shared control.** Open a running Build on desktop and phone, send a correction from a tablet and check all three screens. Interrupt the phone’s connection during an approval. Confirm the PC applies it once, the phone catches up and a stale action cannot affect the next turn. Repeat a file save after an external edit and check both versions survive.

## Rollout

The [current WebChat server](../../apps/desktop/src/main/services/webhook-server.ts) serves the chat at the main address and the camera and microphone companion at a separate address. Preserve existing bookmarks, companion links, connector callbacks and automation routes. Keep conversations and projects on the same PC when the interface changes.

**Complete all six stages before replacing WebChat.** Keep the current interface at its existing address during development. Offer OpenDeskMate Web separately at `/web/` for testing. Switch the existing address to the new interface only when the whole plan passes on computers, tablets and phones. Do not automatically publish a preview or enable remote access during an upgrade.

**Preserve data and links.** After pairing, restore the theme, permitted chat titles and valid last conversation when the browser has them. Reconcile browser-only saved prompts by ID and preserve conflicting edits for review. A new hostname cannot automatically read storage from the old address. Provide a guided transfer for local-only prompts. Never turn a saved gateway password into device permissions or clear companion credentials.

**Temporary fallback.** Let the owner switch back in desktop settings without reinstalling, resetting history or restarting a task. Only allow the older interface remotely if it enforces the same privacy and device checks. Otherwise keep it local and disable remote access during rollback. Verify the switch in both directions before changing the default.

## Proposed design

The Windows app owns tasks, permissions, model sessions, files and spending. Desktop and browser share React views and send named requests through separate connections. A browser never gets the desktop's general command interface, provider keys or a way to open an arbitrary PC port.

Today [WebChat](../../apps/desktop/src/main/services/webhook-server.ts) builds its own HTML and polls full conversations. The [desktop interface](../../apps/desktop/src/renderer/lib/accomplish.ts) expects Electron. Keep the existing desktop connection. Give the browser its own entry page and a small set of requests for each feature. Both paths should use the same Windows services for decisions and execution.

### Walkthrough from a chart to a working project

| What the owner does | What the PC does | What the other devices see |
|---|---|---|
| On a laptop, choose “Build this project” on a chart and name the folder. Review the draft and press Run. | Check the device, agent and project, then stage the source and assets in a new folder under the agent workspace. | One new Build task appears for authorised devices. |
| On a phone, review the proposed edits and checks. | Verify that this approval still applies to the current request and save the approved scope and checkpoint. | The task continues once. The approval closes on all screens. |
| On a tablet, raise a paused allowance, then lose the connection. | Record the action once and resume the original request within the shared allowance. | The desktop shows the result. The tablet catches up when it reconnects. |
| On a phone, interact with the preview and request a correction. | Route input to this project only, apply the correction and run the relevant checks. | All screens show the changed files, check results and final answer. |

### Rules for the shared controls

- Each change carries a unique action ID and the task, request or file version the device saw. Check permissions and reserve that ID before running the action. Return the prior result for a retry. If the PC restarts with an uncertain result, check the actual state before allowing another attempt.
- Send a compact task list, then load the selected conversation in pages. Number live updates. On reconnect, deliver missed updates or a fresh snapshot. Never load other conversations just to refresh the sidebar.
- Keep personal screen state on each device. Sync ordinary drafts only between authorised devices. Keep Incognito data out of shared lists, searches, browser storage, notifications, logs and cross-device replay.
- Keep model credentials, subscription sign-in and native Windows dialogs on the PC. Provide an authorised remote equivalent or an explicit “Continue on PC” action for operations that require local interaction.

## Six implementation stages

The owner approved all six stages in this order. Each stage adds working features to the separate web interface. Test each feature on all three screen sizes as it arrives. Keep the results in one checklist for the final switch.

### 1. Shared foundation

1. **Record the starting point.** Use v0.7.8 as the baseline. List each action, shortcut and setting in [desktop Chat](../../apps/desktop/src/renderer/pages/Execution.tsx), [Build](../../apps/desktop/src/renderer/pages/Build.tsx), the [desktop bridge](../../apps/desktop/src/preload/index.ts) and WebChat. Record its web equivalent, required permissions and a repeatable check. Include special cases such as Incognito, stopped tasks and empty workspaces.
2. **Share the Windows task controls.** Bring the [desktop engine](../../apps/desktop/src/main/runtime/desktop-agent-engine.ts) and [web task path](../../apps/desktop/src/main/runtime/task-orchestrator.ts) under one set of rules for starting, continuing, approving, stopping and charging work. Define the requests and events in the shared TypeScript package. Package a separate browser entry with the Windows app. Keep Electron access behind the desktop connection.
3. **Pair and authorise devices.** Add the four profiles, permission overrides, expiry, logout, revocation and an activity record without message content or secrets. Check the device, allowed projects and current permissions for every request, live subscription, file transfer and tool call. Recheck pending actions when rights change. Limit pairing attempts, request rates and upload sizes. Use encrypted remote connections and check browser origins on both HTTP and [WebSocket connections](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html).
4. **Protect existing connections.** Preserve local PC and permitted local network access. Set up Serve and Funnel independently, with clear on and off controls. Change only OpenDeskMate’s configuration. Check old web routes for ways around pairing. Keep automation and companion credentials separate from browser sessions.
5. **Prove the two hardest paths early.** Send a filtered [task list](../../apps/desktop/src/main/store/taskHistory.ts) and live progress to a paired monitor. In parallel, try an isolated, interactive project preview on a phone using the Windows tools in stage 5. Resolve any focus or isolation problem before building the full preview controls.

**Pass when** two screens can follow one task, revocation cuts off the selected device immediately and monitoring causes zero model requests. Test stale sessions, direct requests to old routes, conflicting commands, lost replies and reconnects. Confirm that neither an unpaired device nor a paired monitor can retrieve private tasks or start work.

### 2. Chat Mode

- Bring over the sidebar, Inbox, search, filters, pins, history, rename, archive and delete. Include projects, folders, workboards, saved prompts, recipes, schedules and the action menus. Make every destructive action use the same confirmation and record on the PC.
- Support agent and model selection, including actual model IDs, subscriptions and configured providers. Preserve normal history and memory. Switching to Incognito starts a fresh, session-only conversation. A device changing agents must leave the other screens alone.
- Add streaming replies, stop, corrections, follow-ups, [agent questions](../../apps/desktop/src/main/agent-question-api.ts) and [permission requests](../../apps/desktop/src/main/services/webhook-permissions.ts). Retain per-agent activity settings, essential progress, usage, costs, context, focus, themes and shortcuts.
- Accept long prompts without silent truncation. Stage large inputs on the PC or explain the limit before sending and keep the draft. Support uploads, approved workspace files, downloads, voice input, app connectors and messaging with delivery status. Apply the originating device’s limits to scheduled and delegated work.

**Pass when** a prompt longer than 8,000 characters retains its final line, a normal follow-up remembers the prior conversation and an Incognito follow-up cannot access it. Check deletion across devices, a denied external send and two simultaneous answers to one question. Verify that only one answer takes effect.

### 3. Interactive answers

- Reuse the [answer components](../../apps/desktop/src/renderer/components/chat/rich/), [interactive controls](../../apps/desktop/src/renderer/components/chat/InteractiveAnswer.tsx) and [answer actions](../../apps/desktop/src/renderer/components/chat/AnswerActions.tsx) in both modes. Keep the per-agent display choices, feedback, follow-up drafts, saved approaches, Scrapbook, postcards and saving as a skill.
- Track each of the [20 desktop answer features](../rich-answers.md) separately. Cover charts, HTML, mini apps, diagrams, tables, code, SVG, images, comparisons, metrics, long answers, equations and calculators, timelines, sources, maps, forms, file previews, version history, selected text and verification reports.
- Fit expanded previews to the space left by the controls. Support touch zoom, selection, copying and exports to the viewing device. Isolate generated content from the app and credentials. Use authorised file references for documents, media and downloads.
- Connect “Build this project” to [answer staging](../../apps/desktop/src/main/services/build-mode/stage-answer.ts). Ask for a new folder name under the selected agent’s workspace. Reject collisions and paths outside it. Transfer the selected version and large assets by reference and let the owner edit the Build draft before running it.

**Pass when** each feature works with a saved example in its supported modes. Check PNG, SVG, CSV and spreadsheet exports, a large chart handoff and a blocked attempt to access private data from a preview. Local adjustments and draft creation must spend zero model tokens. Complete the Build handoff check in stage 4.

### 4. AI Build Operator

- Move the task decisions in the Build page and [Build dispatch](../../apps/desktop/src/renderer/lib/dispatch-build-task.ts) into shared Windows controls. Tie each run to its agent, model, workspace, starting files, deliverables and checks. Resolve input files automatically where possible. For open-ended work, inspect briefly and present the proposed changes and checks for approval.
- Preserve the compact header, thin prompt box, task history, phase indicator, plan, edited file counts, subagent progress and results. Support starting, steering, stopping, continuing and reviewing work from any permitted device.
- Use one [Build token ledger](../../apps/desktop/src/main/services/build-mode/token-budget-ledger.ts) across devices. Include cached history and subagents. Check the next request against the allowance before sending. Keep warning colours, adjustable thresholds, increases, unlimited use and resume controls subject to separate permissions and project limits.
- Let the agent recover from routine failures, explain a failed repeat and try another approach. Return stalled subagent work to the parent. Inspect possible partial changes before retrying. Keep prior checks tied to their original request. A stopped or finished run stays closed.

**Pass when** the chart opens in its new project, the token limit can pause either the first or a later request and each resumes exactly once after an increase. Verify that two competing corrections cannot start two runs. Disconnect during Stop, simulate a stalled subagent and reconnect after completion. Check the final state, actual files, verification results and token totals on every screen.

### 5. Development tools

- **Workspace and editor.** Add the file tree, search, creation, rename, delete, uploads, downloads, ZIP handling, editing, diffs, presets, checkpoints and [safe undo](../../apps/desktop/src/main/services/build-mode/undo-file.ts). Resolve project IDs on Windows. Check actual paths, including junctions, at the time of access. Preserve both versions after a conflicting edit.
- **Runtime and preview.** Provide start, stop, restart, build, logs, [quality checks](../../apps/desktop/src/main/services/build-mode/quality-checks.ts), screen sizes, screenshots and before-and-after review. Extend the [existing preview tools](../../apps/desktop/src/main/services/build-mode/runtime-tools.ts) to keep an isolated project view per device. Stream only that view. Separate viewing from input and map taps, typing, scrolling and resizing to the correct view.
- **Preview isolation.** Verify that the [running project](../../apps/desktop/src/main/services/build-mode/dev-process-manager.ts) owns the target service. A port printed in a log is insufficient. Constrain navigation, redirects, embedded requests and screenshots to approved destinations. Close the view on revocation or runtime replacement. Never forward a general desktop capture or a raw local port.
- **Developer controls.** Include [terminal sessions](../../apps/desktop/src/main/services/build-mode/terminal-manager.ts), [Git](../../apps/desktop/src/main/services/build-mode/git-service.ts) status, diffs, branches, commits, pull, push, merge, stash, conflict review and draft pull requests. Include [Harness Lab](../../apps/desktop/src/main/services/harness-lab/) trials, automation, results and rollback. Preserve confirmations and spending limits.

**Treat unrestricted commands as control of the PC.** A working folder alone cannot contain a shell or project script. Require explicit trust for unrestricted execution. Where Windows cannot enforce a restricted device’s limits, disable that operation on that device and explain how to complete it on the PC. Apply this rule to [agent tools](../../apps/desktop/src/main/runtime/task-tool-scope.ts) too.

**Pass when** a phone can fill in a form, see live updates and take a project screenshot while a private conversation remains open on the PC. Verify that desktop focus stays put. Test misleading ports, redirects, repeated taps after reconnect, restricted commands, conflicting saves, rollback and declined Git pushes.

### 6. Remote and mobile use

| Screen | Proposed layout | Essential check |
|---|---|---|
| Computer | Familiar desktop panels, resizing, focus mode and shortcuts | Work with keyboard and mouse and compare files alongside the preview. |
| Tablet | Collapsible panels and optional split view | Rotate during a task without losing edits, scroll position or access to Stop. |
| Phone | Bottom navigation for Chat, Projects, Preview, Activity and More | Send a message, review changes and approve a request with the keyboard open. |

- Make controls usable without hover. Check zoom, touch targets, accessible names, keyboard focus, light and dark themes and reduced motion. Keep the composer thin. Offer camera, microphone and file picker alternatives when browser permissions are denied.
- Add browser installation with a cache limited to public interface assets. Keep the test version separate from WebChat and companion routes. Show offline status and preserve draft edits without sending commands automatically on reconnect.
- Offer opt-in alerts for questions, approvals, budget pauses, failures and completion. Keep notification text private and check access again on opening. Include an Inbox fallback and explain [Home Screen installation for iPhone and iPad notifications](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). Count human activity when deciding whether the owner is away. An idle browser must not suppress Telegram alerts.
- Show PC availability, last update, connection quality, disk space and active tasks. Offer a low bandwidth mode with fewer preview frames and on-demand media. Provide pairing instructions, device names, last access, permissions and revocation on the PC.

**Pass when** the owner can complete the chart walkthrough across three devices, including a network change, phone lock, draft conflict and PC sleep. Confirm that waking the PC restores the actual task state. Compare transferred bytes on the same task in normal and low bandwidth modes.

## Release checks and rollback

1. **Complete the feature checklist.** Require evidence for each existing desktop and WebChat action and each new control. Test the Windows desktop with web access disabled and enabled. Resolve missing features before switching. Mark a device or workflow unverified until it has actually been checked.
2. **Run the automated checks.** Follow [the repository checks](../../CONTRIBUTING.md) for types, unit tests, integration and Windows end-to-end tests. Cover permission combinations, old routes, privacy, reconnects and simultaneous actions. Use disposable profiles and the repository’s test cleanup. Compare startup time, first reply time, memory and network traffic with the baseline using the same fixtures.
3. **Check real devices and connections.** Cover desktop Edge, Chrome, Firefox and Safari, iPad and Android tablets, iPhone Safari and Android Chrome. Test browser and installed modes where available, private Serve and public Funnel separately, plus local access. Include slow links, denied permissions and a revoked device with an open connection.
4. **Rehearse the upgrade and fallback.** Test the Windows installer, portable build and upgrade from v0.7.8 with sample history, prompts, settings and projects. Check the existing address on port 18888, companion routes, sign-in callbacks, uploads, webhooks, automation requests and live events. Switch both ways during a task. Confirm no lost history, repeated commands, changed permissions or unexpected network exposure.
5. **Switch only after all six stages pass.** Provide setup, pairing, privacy, recovery and troubleshooting guidance. Keep the temporary fallback available through the transition. A failed check keeps the existing WebChat in place. Publishing a release or enabling internet access remains a separate owner action.
