# OpenDeskMate Web verification

**Decision — retain WebChat at the existing root URL.** This is an opt-in implementation at `/web/`. All six areas have working code. Final acceptance is open. The observed tests used Windows and disposable data. They do not establish that every physical device, real service, legacy bookmark or upgrade path works.

See the [setup guide](opendeskmate-web-guide.md), [plan](opendeskmate-web.md) and [action inventory](opendeskmate-web-inventory.md). The inventory maps the bridge, desktop actions, keyboard shortcuts, Settings sections and old WebChat. It distinguishes controls that remain on Windows from those with narrower or matching browser behaviour. Use it as the detailed test list, not a count of passed features.

## Web Build preview and history after v0.7.11

The [workspace guide](opendeskmate-web-guide.md#work-on-a-project) explains **Build history** and the **Options** button. The v0.7.11 installer predates these fixes.

- Chrome and Edge exercised the production Web bundle with a disposable HTTP host at 1366 × 850, 810 × 1080 and 375 × 730. The host counted transcript reads. Filtering the list made none for the saved Build, selecting it fetched its messages, and reloading the workspace did not fetch them again. The same tests held each resize response to check the toolbar position and previous image while switching devices.
- Windows tests cover the 60-message page boundary, multiple runs, explicit follow-up, old entries with missing Build fields, deleted sessions, ambiguous links, incorrect projects, private tasks and revoked access. The desktop Build list determines which stored sessions can be reopened after general history drops an older task. No historical task is written back by opening it. Sending an authorized follow-up can restore it under the normal task history limit.
- The Electron test used an isolated loopback project. It inspected the returned JPEG pixels after scrolling and clicking, checked PNG capture, denied another project's view and rejected a closed listener even while its process remained alive. It also checked that revocation interrupts a stalled stream. The fixture measured 61 ms from click to a changed captured frame in one run, compared with 154–299 ms in earlier runs. These are local observations, not internet latency guarantees.
- Browser-side tests also cover swipes, wheel movement, delayed input, a stalled streaming proxy, slower polling, hiding a tab and discarding stale clicks. Repeat on a physical phone using the intended internet connection to check network delay, smoothness and changes in orientation.

## Web Build workspace after v0.7.10

The [workspace guide](opendeskmate-web-guide.md#work-on-a-project) describes the source update. The existing v0.7.10 installer predates the redesigned workspace.

On Windows, 406 Web unit tests, 13 integration tests and three Electron end-to-end scenarios passed. The scenarios used disposable projects, paired clients and a local provider. They covered conflicting saves, restricted actions, session continuity, Incognito isolation and restart recovery.

- [Project access](../../apps/desktop/__tests__/unit/renderer/desk-web-project-access.unit.test.tsx) covers changing permissions during project selection, restricted tools, low-data refreshes, restoring a layout, removing project access and swipe navigation.
- [Browser checks](../../apps/desktop/__tests__/browser/desk-web.smoke.cjs) used local fixture data in Chrome and Edge at 1366 × 850, 810 × 1080 and 375 × 730. They exercised the Chat handoff, project explorer, editor, split preview, restricted Git and checks, console and allowance controls. The phone test also switched to a 730 × 375 landscape split and back.
- Chrome exercised offline drafts, rotation, Inbox, a cancelled camera request and the 20 interactive answer examples in both modes at all three sizes. These simulations do not establish physical phone, tablet or public network behaviour.

## Project tools on Windows after v0.7.9

The [phone setup steps](opendeskmate-web-guide.md#give-an-existing-phone-project-tools) apply to the updated source. The v0.7.9 installer predates these changes. Existing paired devices retain their saved permissions and shared project selections.

On Windows, the production build and TypeScript checks passed. The Web suite passed 369 unit tests, 13 integration tests and three end-to-end scenarios. A final focused run passed 73 tests covering project access, agent tools, project review and task controls. Chrome and Edge exercised the project tools at 375, 810 and 1366 pixels wide. These runs used browser windows on Windows. Physical phone and internet testing remain open.

- The [phone interface tests](../../apps/desktop/__tests__/unit/renderer/desk-web-project-access.unit.test.tsx) cover finding locked tools, choosing a project, opening the project console, previewing static HTML and distinguishing a limited scan from Windows tests.
- The [Git review tests](../../apps/desktop/__tests__/integration/main/desk-web-project-git.integration.test.ts) use temporary repositories. The restricted view compares tracked files with the staging area. It cannot certify an entirely clean repository.
- The [provider test](../../apps/desktop/e2e/specs/desk-web-provider-integration.spec.ts) uses a deterministic local provider and the actual OpenCode executable. It verified that listing, search, syntax checks and Git status returned results to the model. The same browser was denied the Windows terminal, native Git, script checks and runtime startup. The test does not send files to an external model.

## Earlier Web checks

The local Windows run used the v0.7.8 working tree based on `84495550`. The app version and existing release files were left in place.

### Initial focused run on Windows

The latest shared, desktop and browser type checks, service worker check and production build passed. All **330 Web unit tests in 25 files**, **six integration checks** and **three Windows end-to-end scenarios** passed. Chrome and Edge passed the three browser sizes. Chrome repeated all 120 interactive-answer examples and the three mobile scenarios. The final addition to the provider scenario checked legacy clients and passed in a separate rerun.

- In the [approval test](../../apps/desktop/e2e/specs/desk-web-integration.spec.ts), a browser pressed **Approve and run** and lost the reply after the host accepted it. Only one approval reached Windows. A result lookup returned the original task ID. A different browser received HTTP 409 for that receipt, as did the original browser after its permissions changed. Separate tests exercised offline waiting, online recovery, cancellation, expiry and access changes. This simulates losing the HTTP response, not an actual change of mobile network.
- The [OpenCode test](../../apps/desktop/e2e/specs/desk-web-provider-integration.spec.ts) used a real Windows host, four isolated HTTP clients, the actual OpenCode executable and a deterministic loopback provider. A regular follow-up carried the first question and answer. Incognito excluded both ordinary turns, retained its own context and stayed invisible to a second client. Monitor could observe the ordinary conversation without starting a model request. The test checks what the provider received, not model reasoning quality.
- A one-token Build limit paused before the first provider call. Two submissions with one approval ID resumed it once. A second device continued the same Build with 136 tokens used against a 137-token cap. Again, no provider request left the PC before approval. Two different increases raced and only one succeeded. The two completed turns recorded 272 fixture tokens in total and no outstanding reservations. A separate delayed turn was stopped from the other device. Its late answer was absent and the run stayed stopped. This is a controlled usage fixture, not a provider invoice.
- The same isolated profile exercised a token-authenticated automation health request, an upload checked byte for byte, companion pairing through the PC, separation of browser and machine credentials, a callback missing OAuth state and disabling the preview. The paired companion and the authenticated automation both survived fallback. No live identity provider, connector or Tailscale network was used.
- During development the first non-mock test created an empty `Small build` folder in the default agent workspace. It was checked and removed. The Windows test bootstrap now also directs non-mock Build work into the disposable profile. The test checks the actual workspace before starting work and verifies the temporary upload directory.

### Latest full Windows run

The full suites ran again after the browser, provider, shared control and legacy client changes. The focused tests above are included in these counts.

| Check | Result |
|---|---|
| TypeScript and production bundles | Shared, desktop, browser and service worker passed. Vite reported large chunks including PDF and chart rendering. |
| Unit | 2,170 passed across 195 files with three workers and a 25-second timeout. |
| Integration | 712 passed and 12 skipped across 33 files with one worker and 90-second test and hook timeouts. The [system path suite](../../apps/desktop/__tests__/integration/main/utils/system-path.integration.test.ts) skips 11 macOS and one Linux check on Windows. |
| Windows Electron | All 30 tests selected by the repository configuration passed, including all three Web scenarios. |
| Browser | Chrome and Edge passed the three layout workflows. Chrome passed the three mobile scenarios and 120 interactive-answer examples. These were emulated screen sizes on Windows. |
| Windows package | All 90 Web files matched the built distribution byte for byte. The isolated unpacked app passed its startup, preview, pairing and fallback checks. The disposable build was removed and the workspace dependency link restored. The installed app and existing release files were unchanged. |

### External checks still open

The Windows machine reported Tailscale stopped. The local tests did not start Serve or Funnel or change the owner's network. They used browser layouts on Windows, with no physical iPhone, iPad, Android or native Safari session available. There was no configured code signing certificate or disposable Windows installation host for the [upgrade procedure](../../apps/desktop/scripts/verify-windows-upgrade.ps1). Keep WebChat at its existing address until the acceptance checklist below passes. The preview also leaves credential administration, certain native commands and some detailed reviews on the PC. Browser notifications require the page to be running.

### Evidence collected during development

- TypeScript passed for the shared package, desktop and browser worker. The desktop production build passed. Subsequent browser, main process and preload builds passed with the additional controls.
- The initial full unit run passed 2,047 tests across 187 files. This includes browser access, search, folder edits, task admission, private uploads, memory, storage, tools and rendering. Later focused checks overlap these tests.
- The full integration run passed 707 tests with 12 skipped across 32 files. An earlier run timed out while waiting for the monthly usage bar. The 64 tests in the SettingsDialog file passed in isolation and the subsequent full run had no failures.
- The Windows Electron suite passed 28 tests. The expanded two-browser host scenario passed again after adding search, Workboard conflict, folder, permissions and usage cases. The Chrome smoke and rich-answer checks passed on the subsequent production bundle. The new CI step runs these Chrome checks after the Windows E2E suite. Hosted CI has not run on this local change.
- A disposable Windows packaging run produced an installer, portable, blockmap and update metadata. All 81 Web files in that build matched the original browser bundle byte for byte. The unpacked app and the actual portable launcher each passed the Web asset, pairing gate and classic fallback checks with clean test profiles. No signing certificate was configured. The scratch runner removed these unsigned outputs. This run preceded the additional Workboard, file, queue, prompt and Help controls. It did not install or upgrade the owner's app.
- After those controls were added, type checking, the production build and all 207 Web unit tests passed, including three simulated Tailscale route ownership checks. The expanded Windows host scenario passed with real workboard updates, stale rename rejection and queue access checks. The message queue tests used synthetic jobs and the background manager tests used simulated child runs.
- The first expanded browser bundle passed all 12 combinations for chart handoff, Build review, files, allowance controls, starter actions, saved prompts, recipes, draft shortcuts and Help. It also passed the 120 Chrome answer checks. An older local WebKit binary was incompatible with the Playwright driver. The successful run used the matching WebKit 27.2 binary in an isolated test folder.
- A second disposable x64 Windows build included the additional panels. All 84 browser files in the application archive matched the tested distribution byte for byte. The unpacked app launched with a fresh profile and passed the asset, pairing gate and classic fallback checks. This second check used the unpacked app only. No replacement installer or portable was retained.
- Subsequent focused testing covered shared Build approval with two browsers and a PC, withdrawal, expiry, revocation, changed files, changed allowance and model, and simultaneous decisions. Tested subscription choices and disconnection using simulated providers. No provider, Git host or message recipient was contacted.
- Five Git integration tests used real local repositories in disposable test directories. These cover discarded changes, changed files after review, stash identities, backup restore, safety branches, ignored files and recovery history. Native Git and unrelated external file editors do not share one lock. Avoid concurrent edits during a destructive operation.
- Local draft and schedule tests covered the next-job planner, checklist, notes, Postcard, schedule text and diagnostics. Browser alert tests checked separate question and approval preferences, no private text and deduplication. Windows reported Tailscale stopped. The route checks used simulated state and left the live gateway unchanged.
- A previous focused Web unit run passed 278 tests across 21 files. This includes 27 staging tests for large embedded images, JSON, edited artifact versions, stale references, revoked access, links, rollback and out-of-scope paths. Native image attachments use the shared gallery without a duplicate thumbnail. A disconnected saved model leaves the prompt editable.
- The expanded Windows host scenario passed with a chart source over 450 KB linked to a completed assistant message. A second browser approved the proposal, a repeat returned the original task ID and Windows recorded one run. Changing the first device's grants invalidated its old staged reference as expected. A separate proposal then ran with PC approval.
- On the updated production browser bundle, all three Chrome layouts passed the draft and Build flow, including a complete rewrite of the prompt that preserved the staged file reference. All three passed simulated rotation, keyboard filtering, camera cancellation, offline drafts, private Inbox navigation and service worker fallback. The rich-answer run passed all 120 checks after synchronising text selection with the end of scrolling. The first attempt selected text while the toolbar was still handling the previous scroll.
- Edge 159 repeated the three layouts with starter actions, prompt templates, shortcuts, Help, chart handoff, output review, files and allowance controls. The focused integration run passed all six checks for Git and isolated Windows preview. TypeScript also passed for the shared, main, browser, desktop and worker code.
- A disposable Windows x64 package contained all 90 tested Web files byte for byte. Its fresh profile started with the preview off. The local browser assets, pairing gate and classic fallback passed. The scratch directory was removed and the workspace dependency link restored. The existing installer and portable were unchanged.
- The [restart test](../../apps/desktop/e2e/specs/desk-web-restart-integration.spec.ts) opened the same isolated profile four times with the current Electron build. Saved prompts, settings, workspace selection, unsaved project edits, the ordinary transcript and a paired Chat device survived app restart. Reusing the prior action ID returned HTTP 409. The private chat was inaccessible. Disabling the preview and restarting restored local WebChat. Re-enabling rejected the old cookie. This checks app restarts and rollback within one version. A signed installer upgrade, full Windows reboot and sleep or wake on hardware are separate checks.

| Stage | What was exercised | Still needs independent acceptance |
|---|---|---|
| 1. Access and shared control | Real Windows Electron host, two isolated Chromium clients, separate cookies and grants, PC approval, revocation, project visibility, direct request denial and local fallback. Tests also cover code expiry, session restoration, changed grants, duplicate action IDs and lost-result handling. | Test trusted and revoked physical browsers through each Tailscale route. Check companion camera capture and a successful OAuth sign-in with disposable credentials. |
| 2. Chat | A prompt over 10,000 characters retained its final marker. Normal history was shared while PC and browser Incognito tasks stayed isolated. Tests cover private search filtering, sending restrictions, schedule controls, draft conflicts, folder edits, budget display and memory rollback. | Check the same session isolation across an actual phone reconnect. Exercise a test connector recipient and fixture schedule. Test camera and dictation permissions on hardware. |
| 3. Answers | Chrome ran all 20 examples in Chat and Build at three viewport sizes. Verified generated markup isolation, local controls, source references, version restore, PNG, SVG, CSV and filtered spreadsheet contents. Fixture interactions did not dispatch model tasks. | Test real output from configured providers, device downloads and OS share controls. Repeat large asset handoff from an actual saved answer. |
| 4. AI Build Operator | The Windows host rejected project collisions and traversal, approved a staged project once after losing a browser response, and recorded one completed run. OpenCode and a loopback provider verified both initial and later budget pauses, one resume and a cross-device Stop. Tests also cover all four spending modes, restricted tools, steering, output review and recovery. | Run a multi-turn project with subagents on the three physical devices. Interrupt a budget decision and Stop on a real network. Verify one dispatch, one allowance, actual changes and no restart after completion. |
| 5. Development tools | Conflicting saves retained the current file. Windows offscreen Electron preview accepted input and resize, retained form data and did not steal focus. Tests rejected an unrelated listener and a mismatched process, and closed the preview on revocation. A full-page capture of a 1,800-pixel page succeeded and a 50,000-pixel page was refused. Browser component tests cover annotation, export, the comparison slider and split terminal drafts. Tests cover Git controls, tool grants, checks, presets, checkpoint handling, Lab and upload lifecycle. | Verify touch input and screen capture on a phone. Use a disposable remote for Git publishing and a disposable test VM for unrestricted execution and experimental code. Confirm native dialogs remain PC-only. |
| 6. Devices and network | Edge, Chrome, Firefox and WebKit ran the basic workflow at 1366 × 850, 810 × 1080 and 375 × 730. All 12 browser/size combinations passed with synthetic messages. Low-data mode reduced one JSON message with a 256 KiB base64 field from 262,393 to 249 bytes before media was requested. | Real Safari, iPhone, iPad and Android phones/tablets, installed and regular modes, slow networks, lock, network changes, PC sleep and background notification behaviour. Measure actual end-to-end traffic. |

The browser check used desktop browser engines and emulated touch dimensions. WebKit on Windows does not establish Safari compatibility. The low-data comparison measures a single serialized fixture. It excludes network headers, compression, later media loads and other requests. The browser-delivered alerts require a running page. There is no unattended push service.

The two-client Electron fixture also compared the task lists served by the same running PC. With a long Chat prompt and a completed Build, the classic response was 31,911 bytes of JSON. The compact list was 958 bytes. The paired client loads the selected conversation separately. In that run the second client detected the first simulated answer after 197 ms. That timing includes polling a local mock and says nothing about real provider latency. Reloading the browser and retrying the same action yielded one task.

## Browser performance

Five fresh Chrome 159 sessions per mode used the same 32 conversations of 24 messages each. The local fixture responded after 350 ms with one 206,906-byte image. Timing starts at navigation or the Send click and ends with visible content. The recorded build used `web-CI3NjURV.js`, after deferring the rich renderer and developer tools, before the final handoff changes. WebChat comes from commit `84495550`.

| Median | WebChat | Web | Low bandwidth |
|---|---:|---:|---:|
| Editable composer with history | 699 ms | 854 ms | 902 ms |
| First visible reply | 4,119 ms | 685 ms | 2,133 ms |
| Live JavaScript heap after collection | 3.19 MB | 7.10 MB | 5.73 MB |
| Startup body bytes | 945,587 | 742,590 | 742,590 |
| API and event bytes | 1,114,117 | 296,741 | 20,895 |
| All bodies through 6.2 seconds after Send | 1,780,490 | 1,559,311 | 1,283,465 |

The initial Web build transferred 1,284,059 bytes at startup. Loading the conversation renderer when the user types or opens a conversation and fetching tools on first use cut that to 742,590 bytes. Some downloads move to later in the session. Web still used more JavaScript memory and this run took longer to become editable. The first reply reached the screen sooner because the new client can use updates between WebChat polls. Low bandwidth delayed 276,042 bytes until the image was opened.

These are Chrome loopback measurements. They exclude authentication, the service worker, provider and wide-area network latency, HTTP headers, transport overhead and desktop process memory. Measure packaged PC startup and total working set separately before switching.

## Reproduce the checks

Use a Windows development checkout with dependencies installed as described in [CONTRIBUTING](../../CONTRIBUTING.md). Use a test account, fixture projects and isolated services. Never point these checks at an owner's installed profile. The desktop test runner and scratch runner own their temporary files.

```powershell
pnpm typecheck
pnpm -F @accomplish/desktop test:unit --maxWorkers=3 --testTimeout=25000
pnpm -F @accomplish/desktop test:integration --maxWorkers=1 --hookTimeout=90000 --testTimeout=90000
pnpm -F @accomplish/desktop build
pnpm -F @accomplish/desktop test:e2e
```

For fast checks use `pnpm -F @accomplish/desktop test:unit desk-web`, `pnpm -F @accomplish/desktop test:integration desk-web` and `pnpm -F @accomplish/desktop test:e2e desk-web`. Check the service worker separately with `pnpm -F @accomplish/desktop exec tsc --noEmit --target es2022 --lib 'es2022,webworker' --skipLibCheck --moduleResolution bundler --module esnext web/sw.ts`.

After building, run these in a fresh PowerShell session. Run the draft workflow in the available browsers, then use Chrome for the mobile scenarios and the 20 examples in both modes on all three screen sizes. Record skipped drivers and repeat with matching Playwright binaries. The benchmark uses its own synthetic sessions.

```powershell
$env:ODM_BROWSER_DRAFTS = '1'
Get-Content -Raw apps/desktop/__tests__/browser/desk-web.smoke.cjs | pnpm test:scratch
$env:ODM_BROWSER_ONLY = 'Chrome'
$env:ODM_BROWSER_MOBILE = '1'
Get-Content -Raw apps/desktop/__tests__/browser/desk-web.smoke.cjs | pnpm test:scratch
$env:ODM_BROWSER_RICH = '1'
Get-Content -Raw apps/desktop/__tests__/browser/desk-web.smoke.cjs | pnpm test:scratch
Get-Content -Raw apps/desktop/__tests__/browser/desk-web.performance.cjs | pnpm test:scratch
```

## Acceptance before changing the default

Use one Windows fixture account, two fixture agents, synthetic credentials and three browsers paired with different grants. Record the OS, browser, build revision, connection mode, grant changes, task IDs and before/after metrics. Keep credentials and message bodies out of logs. Repeat the detailed [inventory](opendeskmate-web-inventory.md) with the preview off and on.

- [ ] Compare the local v0.7.8 baseline and candidate using the same profile copies and deterministic provider. Measure five cold launches, time from Send to first text, peak working set and transferred bytes in normal and low bandwidth modes. Investigate regressions before switching.
- [ ] Check the chart → named workspace → reviewed scope → approved run → budget pause → one resume → interactive preview → correction → completion walkthrough across three physical devices. Confirm files, costs and history. Repeat with stale approvals, cancelled work, a stalled child, simultaneous saves and a dropped response.
- [ ] Verify keyboard, touch, rotation, text zoom, light and dark themes, reduced motion, dictation, camera, Home Screen installation and notification denial. Lock the phone and sleep the PC, then confirm the current state on wake without a second run.
- [ ] Verify private Serve in a controlled tailnet. Confirm no accessible history before pairing. Separately test explicit Funnel opt-in and turn it off. Inspect existing unrelated listeners before and after. Never expose a production profile for these checks.
- [ ] Use the repository's [Windows upgrade procedure](../../apps/desktop/scripts/verify-windows-upgrade.ps1) with signed artifacts and a disposable Windows VM or hosted runner. Preserve sample normal history, draft prompts, preferences, a dirty project and agent selection. Verify the clean installation separately. The packaged smoke test alone does not install or upgrade Windows.
- [ ] Check legacy local WebChat before enabling, with a fully trusted local device, and after disabling. Verify companion pairing, webhook automation, authentication callbacks, existing prompt transfer and sign-in rejection for the older remote browser. Re-enable, re-pair, revoke and verify no duplicate tasks or changed project data.
- [ ] Resolve outstanding gaps in the inventory and obtain owner acceptance before switching the default. Keep the fallback available. A release, publication and live network exposure are separate decisions.
