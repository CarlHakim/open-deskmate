<p align="center"><img src="./docs/logo.png" width="82" alt=""></p>
<h1 align="center">OpenDeskMate</h1>
<p align="center"><strong>An open-source AI workspace for Windows</strong><br>
Chat with your files, build and preview apps, and manage the work your agents take on.</p>
<p align="center">
  <a href="https://opendeskmate.com/download/"><strong>Download for Windows x64</strong></a> ·
  <a href="https://opendeskmate.com/">Website</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="./LICENSE">MIT license</a>
</p>

[![Build Mode showing the Studio Notes site, its source files and a build performance chart in the AI Build Operator](./docs/build-mode.png)](./docs/build-mode.png)

OpenDeskMate runs on your PC. You choose the model, the folders an agent works in and the actions it can take. The Windows app bundles [OpenCode](./docs/opencode-runtime.md) and its tool runtime.

**[OpenDeskMate Web](./docs/plans/opendeskmate-web-guide.md)** lets you use Chat Mode and Build Mode from a paired computer, tablet or phone while your Windows PC is awake and running OpenDeskMate. To try the optional preview, open **Settings → OpenDeskMate Web** on the PC and select **Enable preview**. Choose each device's permissions and Build projects when pairing it.

Windows builds are currently prereleases. See [GitHub Releases](https://github.com/CarlHakim/open-deskmate/releases) for release notes, installers and portable downloads. Screenshots use sample data.

## Quick start

1. Download the **installer** to set up OpenDeskMate on Windows, or run the **portable** executable directly. The portable app extracts bundled tools at startup, which can take a few minutes.
2. Open **Settings → Model & API settings**. Add an API key, choose a local Ollama model or open **Cloud Providers → Subscriptions**. [Account setup and limitations](./docs/opencode-runtime.md) cover ChatGPT Plus and Pro and the Google AI Ultra pilot.
3. Choose an agent under **Settings → Agents**. Give it a working folder and review its [permissions](./apps/desktop/resources/help-defaults/settings/permission-policy.md). An agent's model override takes precedence over the global selection.
4. In **Chat Mode**, try *“Make an interactive chart of Monday, Tuesday and Wednesday sales of 12, 19 and 15. Which day grew fastest?”* Switch to **Build Mode** when you want to work on a project. Check the selected Build folder first. It can differ from the Chat folder.

## Work with the answer

[![Chat Mode showing recent conversations, projects and an interactive chart](./docs/chat-mode.png)](./docs/chat-mode.png)

Both modes can show interactive charts, sortable tables, maps, diagrams, equations, calculators, forms, images and file previews. Highlight part of an answer to ask a follow-up, save it to the Scrapbook or create a Workboard task.

- **Choose a display per agent and mode.** Find **Rich answers** in Chat's **Appearance** panel or Build's **Activity bubbles** menu. Choose Automatic, Rich, Compact or Text only.
- **Try a design.** Preview offline HTML, SVG or a supported JSX example. Edit the source, compare versions and save a copy to the Scrapbook. A handoff to Build fills a draft for review.
- **Check the evidence.** Inspect source details and tool results. The latest Build report can show changed files and recorded checks. A successful check only covers what it tested.

[Explore all 20 answer features and example prompts →](./docs/rich-answers.md)

## Build and verify

Use the AI Build Operator alongside the file explorer, editor, live preview, terminal, logs and Git tools. Annotate a screenshot, compare layouts, review the diff, then decide what to save or commit.

| Control | What it does |
| --- | --- |
| [Scope and checks](./docs/build-scope-verification.md) | Review proposed changes and verification steps for open-ended work. Inspect evidence before accepting the result. |
| Task allowance | Set a token limit, adjust it when a task needs more room or choose unlimited. Cached history counts. Provider limits and project budgets still apply. |
| Recovery and undo | Agents can work through routine failures and try different approaches. Review conflicts when a checkpoint overlaps edits you made. |
| [Harness Lab](./docs/harness-lab.md) | Opt a workspace into bounded experiments with prompts, settings and scoped code changes. Review results and roll back supported changes. Native code trials require Windows Sandbox and its command-line tools. |

## Organise projects and agents

[![Workboard in Kanban view with example design and editorial tasks](./docs/project-work.png)](./docs/project-work.png)

| [Project management](./docs/project-management-page.png) | [Agent settings](./docs/settings.png) | [Subagents](./docs/subagents.png) |
| --- | --- | --- |
| [![Project overview](./docs/project-management-page.png)](./docs/project-management-page.png) | [![Agent personas and workspaces](./docs/settings.png)](./docs/settings.png) | [![Tracked subagent assignments](./docs/subagents.png)](./docs/subagents.png) |
| Track project usage, estimated cost, budgets, assignees and saved work. | Configure personas, models, workspaces, tools and automation for each agent. | Inspect delegated work, read results and follow up on individual tasks. |

Use Table, Kanban, Timeline or Calendar to plan work. Keep notes, annotated screenshots, checklists and documents with the relevant project. [Interactive workflows](./docs/interactive-work-features.md) · [Subagent controls](./docs/subagent-improvements.md)

## Connect apps and conversations

In **Settings**, choose a connector, follow **Setup**, review **Agent access** and test the saved account. Start with a read-only task. Some services require a bridge, webhook, particular account type or additional provider permissions.

- [App Connector Extensions](./apps/desktop/resources/help-defaults/settings/app-connectors.md) cover 23 integrations and 131 named actions. Open **Actions** to inspect inputs and copy prompts. **Activity** shows recent attempts. The owner asks before changes by default. Other agents start disabled. Generic requests to supported remote APIs require confirmation.
- [Messaging Connector Extensions](./apps/desktop/resources/help-defaults/settings/messaging-connectors.md) cover 17 services. Choose the receiving agent, allowed senders and conversations. Where the connector supplies the necessary message identifiers, replies can refer back to a matching conversation and earlier deliveries, including scheduled messages.

<details>
<summary>View the connector catalog</summary>

**Apps** — Notion, Trello, Obsidian, GitHub, Slack, Dropbox, Canva, OneDrive, Supabase, Google Slides, Tasks, Sheets, Docs, Drive, Photos, Maps, YouTube, Figma, Miro, Gmail, Email Triggers, Google Calendar and Microsoft Outlook.

**Messaging** — Discord, Telegram, BlueBubbles, Google Chat, iMessage, LINE, Matrix, Mattermost, Microsoft Teams, Nextcloud Talk, Nostr, Signal, Slack, Tlon, WhatsApp, Zalo OA and Zalo User.

</details>

## Privacy and costs

Hosted models receive the content you send for processing. Connectors, browser actions and remote tools can also send data outside your PC. Incognito starts a fresh local conversation and does not change a provider's retention policy. Explicit exports and file edits can persist. Review [memory settings](./apps/desktop/resources/help-defaults/settings/memory-user-context.md) and [usage estimates](./apps/desktop/resources/help-defaults/settings/usage-estimate.md) before running unattended work.

## Build from source

Use Windows x64, Git, Node.js 22.12 or later and pnpm 9.15.0. Install Visual Studio 2022 Build Tools with **Desktop development with C++** and the Windows SDK for native dependencies.

```powershell
git clone https://github.com/CarlHakim/open-deskmate.git
Set-Location open-deskmate
pnpm install
pnpm dev
```

Run these commands from the repository root in a second terminal as needed.

| Command | Purpose |
| --- | --- |
| `pnpm typecheck` | Check TypeScript across workspaces |
| `pnpm -F @accomplish/desktop test:unit` | Run desktop unit tests |
| `pnpm -F @accomplish/desktop test:integration` | Run integration tests |
| `pnpm -F @accomplish/desktop test:e2e` | Run Playwright tests |
| `pnpm -F @accomplish/desktop build:win` | Build and verify the installer and portable packages |
| `pnpm -F @accomplish/desktop build:win:portable` | Build and verify the portable package only |

Windows packages land in `apps/desktop/release/`. The release script cleans up temporary packaging and test directories. For MSB8040 errors, install the Spectre-mitigated libraries matching your MSVC toolset. For a native module mismatch, run `pnpm -F @accomplish/desktop exec electron-rebuild`.

The Electron main process, preload bridge and React renderer live in [apps/desktop/src](./apps/desktop/src). Shared TypeScript types live in [packages/shared](./packages/shared).

## Community

OpenDeskMate grew out of the Openwork desktop project. [Contribute](./CONTRIBUTING.md) · [Report an issue](https://github.com/CarlHakim/open-deskmate/issues) · [Contact RenewAI](mailto:opendeskmate@renewai.nl) · [RenewAI website](https://renewai.nl/) · [MIT license](./LICENSE)
