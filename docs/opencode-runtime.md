# OpenCode on Windows

OpenDeskMate uses the [OpenCode 2.5.1 Windows x64 release](https://github.com/anomalyco/opencode/releases/tag/v2.5.1) for both API and subscription models. The local package manifest under `apps/desktop/vendor/opencode-ai` gives the packaged application a stable path to the executable. During Windows installation of the development dependencies, `scripts/install-opencode.cjs` downloads the release and checks both the archive and extracted binary against pinned SHA-256 digests. The same check runs before packaging. The app does not download another runtime when you sign in.

## Connecting an account

In **Model & API settings → Cloud Providers → Subscriptions**, sign in through your browser. Select a model and choose **Use model**. An agent with its own model selection continues to use that override. Start a new conversation after switching accounts.

- ChatGPT Plus and Pro use the ChatGPT plan allowance.
- Google AI Ultra is a pilot with separate usage limits. Google may log prompts, code, tool calls and responses for model improvement, including human review. See [OpenCode provider documentation](https://opencode.ai/docs/providers).
- Each subscription has its own local OpenCode profile. Incognito uses a separate temporary database. The selected credential moves between the two CLI processes through a private pipe. Incognito isolates local history and does not change the provider's data policies.
- **Disconnect** removes the subscription credential. It leaves saved API keys and OpenDeskMate conversations intact.

## Runtime verification

Run the following in `apps/desktop` on Windows x64 after installing dependencies and the local MCP skills.

```powershell
node scripts/install-opencode.cjs
pnpm typecheck
pnpm test:unit
pnpm test:integration --maxWorkers=2 --testTimeout=60000
```

The native tests use a local model fixture. They check the first request's tools, agent questions, private history isolation, Build recovery, tool receipts, token reservations and usage settlement. They cannot confirm a live account's entitlement or remaining allowance.

When updating the runtime, review the plugin hooks, model transport, tool schemas, session database and credential commands together. The Build CLI selects a guarded agent registered only after plugin setup. A missing plugin must result in zero model requests. Run the missing-plugin and insufficient-budget tests before enabling a new runtime.
