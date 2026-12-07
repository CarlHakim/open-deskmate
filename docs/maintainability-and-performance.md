# Desktop maintainability and performance changes

## Feature boundaries

- `renderer/pages/WorkboardItem.tsx` owns the Workboard detail route previously embedded in `App.tsx`.
- `renderer/components/build/BuildTerminalPane.tsx`, `BuildFileTree.tsx`, and `BuildPromptComposer.tsx` own terminal rendering, workspace tree interactions, and prompt composition. Their component logic and props were preserved during extraction.
- `renderer/lib/subagent-presentation.ts` shares 29 identical declarations formerly duplicated in Chat and Build. The two screens retain their distinct run-signature logic where their fields differ.
- `renderer/lib/workspace-paths.ts` supplies common path presentation helpers without importing terminal code.
- `main/ipc/model-provider-handlers.ts` and `tool-discovery-handlers.ts` register their respective features. They share error normalization through `register-handler.ts` and input sanitizers through `sanitizers.ts`; existing IPC names and preload contracts are unchanged.
- `main/runtime/warm-session.ts` shares recent-session eligibility and historical-image reset policy between desktop execution and dispatched tasks. The callers retain their gateway, existing-session, prompt fallback and logging behavior.

Build and Execution still contain substantial coordination logic. These extractions establish feature boundaries without attempting a wholesale task-runtime rewrite.

## Performance behavior

Heavy routes load with React lazy imports and a loading state. Navigation mounts the target immediately instead of waiting for the outgoing route's spring animation. Chat, the sidebar, and global permission handling remain available in the shell.

Closed feature dialogs do not initialize during startup. Settings code and closed component state are prepared during idle time after a 1.5-second delay, avoiding most of the first-open penalty; its open-gated data requests still wait for opening. Dialog state is retained after initialization. Search audit and project management load on first use.

Build terminal creation waits until the workspace has painted and is skipped while the terminal section is hidden. Runtime polling uses a shared hook that pauses in hidden documents, skips hidden log/terminal panels, and waits for one request to finish before scheduling another. This avoids overlapping slow IPC requests.

## Measurements on this Windows machine

Measured from local Vite production output through Playwright Electron, with separate user/session data and mocked task execution. These are warm-machine process launches, not cold-cache or installer benchmarks. The UI opened the default empty Build workspace; no application build command or real AI request was run.

| Measurement | Before | After |
| --- | --- | --- |
| Launch to visible Chat input | 2.63–2.81 s | 2.05–2.13 s |
| First Build entry | 1.085–1.118 s | 0.618–0.639 s |
| Return to Build | 0.693–0.701 s | 0.155–0.187 s |
| Return to Chat | 0.605–0.674 s | 0.111–0.296 s |
| Subagents entry | 0.580–0.713 s | 0.216–0.224 s |
| Settings opening after idle preparation | 0.459–0.541 s | 0.568–0.594 s |
| Main renderer JS bundle, uncompressed | 4.46 MB | 1.01 MB |

Before ranges use four comparable baseline runs. After ranges use three final-configuration runs; one encountered an ambiguous text locator later in its extended smoke check, after the timings above had completed. Navigation includes automation overhead, waits for target content, and then waits two animation frames. It does not measure full workspace or terminal readiness. Main bundle size excludes other shared chunks and deferred feature chunks.

Startup and navigation improved. Settings remains modestly slower on first opening and can cost more if opened before idle preparation completes. No improvement is claimed for real provider latency, sustained streaming, large repositories or long-duration memory behavior. Some deferred chunks still exceed Vite's size-warning threshold.

## Validation

- Desktop TypeScript check.
- Production Vite build, including Electron main and preload bundles.
- 101 targeted tests: existing IPC coverage, shared warm-session policy, polling cancellation/visibility/non-overlap, and deferred-dialog state retention.
- Electron smoke check: Chat/Build/Subagents navigation, Settings opening, provider/toolset/project IPC reads, live task event display, Help route, unavailable Workboard item handling, and mounted xterm terminal. Build screenshot visually inspected.
- No provider keys or paid requests were used for verification.

Local profiling scripts, raw measurements and CPU captures are in the ignored `.tmp-profile` directory. Baseline run IDs are `1788604003606`, `1788604033000`, `1788604080895`, and `1788604133394`; final-configuration run IDs are `1788605553478`, `1788605595305`, and `1788605625895`. The complete extended smoke run is `1788605595305`.

## Usability follow-up

The subsequent layout changes retain the existing actions and settings:

- Chat secondary actions live in a labeled **More options** disclosure. Their handlers, disabled states, and mounted state are preserved. Active incognito and voice status remain visible. Compact context information opens the original detailed popover.
- Settings defaults to one category at a time, with **All sections**, Basic/Advanced modes, the setup checklist, and search retained. Search includes advanced categories even in Basic mode.
- Build starts with terminal, logs, and changes panels closed when no saved layout exists. **Show tools** and the existing Sections menu restore them. Existing layout preferences remain respected. Project settings and presets are expandable.
- **Start preview**, **Build project**, and **Run task** distinguish runtime, build-command, and agent actions. Build explains its separate workspace and can open that folder in Chat without changing the agent's default workspace.
- Subagents provides configuration/task actions when empty and a filter reset when no results match. Light-theme primary and secondary text contrast is stronger, with simpler shared button styling.

Validation includes 102 targeted unit tests, TypeScript, production bundles, and isolated Electron checks for category navigation, advanced search, secondary actions, panel restoration, presets, folder handoff, and subagent empty states. Screenshots were reviewed at large and smaller desktop sizes. The performance measurements above predate this usability follow-up; no additional speed claim is made for these layout changes.

## Windows Settings startup in v0.6.4

The Windows v0.6.4 Settings benchmark used seven fresh, isolated Electron starts for each version. The measurement began at the click to open Settings and ended at the dialog's first paint.

| Settings at first paint | v0.6.3 | v0.6.4 |
|---|---:|---:|
| Median time from click | 611 ms | 523 ms |
| IPC requests | 55 | 6 |
| Dialog DOM nodes | 1,583 | 303 |

Optional panels fetch their settings when opened. Searching for a saved value, such as a custom model or workspace path, also loads the summaries needed to find its panel.

## Windows Chat recall and latency

In v0.6.4, regular Chat creates its title locally from the prompt, up to 60 characters long. Title generation makes no provider request.

Each agent’s memory settings include **Recall from earlier chats**. The default includes all recent conversation notes. **Matching conversation notes** selects up to two snapshots from the same recent set, using terms from the current prompt. Both modes retain the ordinary conversation history, saved preferences, durable notes and recent daily notes. General references without identifying details can miss a snapshot in matching mode. Incognito starts with a separate conversation and excludes those saved notes.

The Windows production-bundle benchmark used a local recording provider, 15 unrelated saved conversations and one conversation containing a decision about a lantern. Each mode ran three fresh chats and three follow-ups with tools off. The order of the two regular modes alternated. The provider returned the decision only when it appeared in the request, and the follow-up asked for a code given in the current chat.

| Mode | Turn | Send to CLI spawn | CLI spawn to provider | Provider wait | Reply to visible text | Send to visible text | Estimated input tokens |
|---|---|---:|---:|---:|---:|---:|---:|
| Full | New | 63 ms | 7,156 ms | 55 ms | 446 ms | 7.77 s | 7,456 |
| Full | Follow-up | 64 ms | 5,298 ms | 60 ms | 437 ms | 5.87 s | 7,494 |
| Matching | New | 67 ms | 6,773 ms | 64 ms | 308 ms | 7.31 s | 1,607 |
| Matching | Follow-up | 55 ms | 6,351 ms | 63 ms | 357 ms | 6.83 s | 1,645 |
| Incognito | New | 47 ms | 7,363 ms | 64 ms | 386 ms | 8.10 s | 1,009 |
| Incognito | Follow-up | 35 ms | 4,231 ms | 58 ms | 287 ms | 4.57 s | 1,046 |

Each column gives the median of three observed values. The test measured the Send click and the first visible answer character in Electron. The request boundary was the local HTTP server receiving the serialized messages and tool definitions. Token estimates use one token per four characters of that input. First-install dependency downloads were excluded. Other build work ran concurrently on this machine.

Matching recall removed 5,849 estimated input tokens per request, about 78% for this fixture. The earlier decision reached the provider on all twelve regular turns. All six Incognito requests excluded it. All nine follow-ups recovered the current conversation code. Most of the wait occurred between CLI startup and the request. The smaller input had mixed effects on total latency in this local test.

A separate two-turn experiment kept the bundled CLI server running. In one run its first answer took 8.33 seconds including startup and the follow-up took 0.44 seconds. The provider received the old agent instructions after the configuration changed. The app therefore continues to launch an isolated runtime for each turn. The Windows Chat recovery path can read a completed reply from the current session’s database when the session ID is known and the final CLI text event is missing, avoiding a second process launch for compatible databases.

To reproduce from `apps/desktop`, run `pnpm exec vite build`, then `node --experimental-strip-types scripts/benchmark-chat.mts`. Set `CHAT_BENCH_SAMPLES` for more repetitions. Run `node --experimental-strip-types scripts/benchmark-chat-runtime.mts` for the separate runtime experiment. Both commands use temporary data and a loopback provider.

## Windows upgrade verification in v0.6.4

The published v0.6.1 installer and a v0.6.4 installer signed with a disposable test certificate both exited successfully in the same Wine prefix. The second installer found the existing installation and updated its registered version to 0.6.4. The saved regular chat, preferences, uncommitted file, Git index and HEAD matched their pre-upgrade contents.

On native Windows, a local copy of the upgraded installation opened the original user prompt and assistant reply in order, retained the workspace preference and uncommitted edit, and exited cleanly. The separate portable executable also opened and exited on Windows. For an in-place test on native Windows, the `Verify Windows upgrade` workflow runs both installers on a disposable Windows runner and repeats the conversation, preference, workspace and portable checks there.
