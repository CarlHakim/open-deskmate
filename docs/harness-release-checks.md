# Harness implementation and release checks

The everyday Build features run with **Harness lab** switched off. To try them, open Build Mode and ask for an open-ended project improvement. Review the proposed files and checks, then approve the task. For experiments, open **Harness lab** on the Build page and enable it for that workspace and agent. Approve the maximum token cost for a manual experiment or a whole automated series. [Harness Lab guide](harness-lab.md)

Quick inspection reads up to five local manifest, README and HTML entry files, up to 32 KiB each. Its built-in suggestions cover missing page language, page title and project commands. You can enter your own change, choose its input files and specify the checks for completion when the initial suggestions do not cover the work you want.

The table traces the 97 approved items to their implementation or an executable acceptance check. A code link identifies where a behavior can be inspected. Measured scope, tool exposure and platform results are recorded below the table.

## Build reliability

Build recognizes named destinations in requests such as “Write one release report in docs/release.md”. It can also check an explicit quoted title, sections, text and labeled facts. The output receipt lists each requirement. For an exact name in the wrong folder, Build inspects workspace metadata and reports the observed location. A complete search covers at most 4,000 entries or 450 ms and skips hidden, generated and dependency directories. An incomplete search or multiple candidates cannot establish a unique alternative. Build can suggest moving a misplaced file when its current bytes match a write from the task. It preserves files with an unknown writer. Deterministic fact checks compare a labeled line with an approved value or a scalar field from a pinned JSON file. Free-form factual claims and qualitative requirements need a reviewer. [Verifier tests](../apps/desktop/__tests__/unit/main/services/build-mode/deliverable-contract.unit.test.ts)

In ordinary Chat, open the composer options and choose **Verify an output** to specify files in the selected folder, a schema for the final JSON reply, or both. **Retry verified outputs** continues an interrupted request with its original checks. A new question starts with no output requirements. Incognito holds its file checkpoint in memory for up to 30 minutes. [Chat composer](../apps/desktop/src/renderer/components/chat/ChatOutputRequest.tsx)

| Item | Behavior | Implementation or test |
| --- | --- | --- |
| R01 | Approve create, update and verify operations for named outputs. | [BuildScopeDialog.tsx](../apps/desktop/src/renderer/components/build/BuildScopeDialog.tsx) |
| R02 | Verify the output contract at the point where a successful turn would end the task. | [task-manager.ts](../apps/desktop/src/main/opencode/task-manager.ts) |
| R03 | Use a fresh file read and the original checkpoint to distinguish a produced output from a pre-existing artifact. | [deliverable-contract.ts](../apps/desktop/src/main/services/build-mode/deliverable-contract.ts) |
| R04 | Check the requested output name against the file on disk. | [deliverable-contract.ts](../apps/desktop/src/main/services/build-mode/deliverable-contract.ts) |
| R05 | Check a declared role using the criterion’s bound content, label or structured fields. | [deliverable-contract.ts](../apps/desktop/src/main/services/build-mode/deliverable-contract.ts) |
| R06 | Resolve output paths inside the approved delivery directory. | [deliverable-contract.ts](../apps/desktop/src/main/services/build-mode/deliverable-contract.ts) |
| R07 | Check declared format, structure, required text and supported structured fields. | [deliverable-contract.ts](../apps/desktop/src/main/services/build-mode/deliverable-contract.ts) |
| R08 | Check declared group members and expected counts. | [deliverable-contract.ts](../apps/desktop/src/main/services/build-mode/deliverable-contract.ts) |
| R09 | Distinguish a required check that passed from a failed, skipped or unavailable check. | [quality-checks.ts](../apps/desktop/src/main/services/build-mode/quality-checks.ts) |
| R10 | Bind a criterion to current file evidence, a recorded project test or an identified review. | [workboard-acceptance.ts](../apps/desktop/src/main/services/workboard-acceptance.ts) |
| R11 | Return unmet criteria for one focused repair through the existing task allowance. | [task-manager.ts](../apps/desktop/src/main/opencode/task-manager.ts) |
| R12 | Resolve named workspace inputs, ask about ambiguous paths, and recheck approved sources on resume. The labeled suite measures recall, unnecessary reads and abstentions. | [build-scope-verification.md](build-scope-verification.md) |
| R13 | Request substantive owner review and support independent named review decisions on the Workboard. | [workboard-acceptance.ts](../apps/desktop/src/main/services/workboard-acceptance.ts) |
| R14 | Restore the approved objective, inputs, outputs and subsequent corrections after context loss. | [request-guards.ts](../apps/desktop/src/main/opencode/request-guards.ts) |
| R15 | Withhold competing sources and unselected data documents while preserving approved inputs and ordinary references. | [request-guards.ts](../apps/desktop/src/main/opencode/request-guards.ts) |
| R16 | Check proposed edit targets, report out-of-scope changes after shell actions and recheck them at completion. | [build-scope-verification.md](../docs/build-scope-verification.md) |
| R17 | Restore the approved source or accept an explicit source switch, comparison or edit-path amendment. | [request-guards.ts](../apps/desktop/src/main/opencode/request-guards.ts) |
| R18 | Distinguish terminal provider rejection, quota exhaustion and a transient failure. | [request-guards.ts](../apps/desktop/src/main/opencode/request-guards.ts) |
| R19 | Bound physical retries and reserve the complete request allowance before each outbound attempt. | [build-budget-transport.integration.test.ts](../apps/desktop/__tests__/integration/main/opencode/build-budget-transport.integration.test.ts) |
| R20 | Interrupt a turn that finishes without a usable final answer or has an unconfirmed tool result. | [adapter.ts](../apps/desktop/src/main/opencode/adapter.ts) |
| R21 | Recover only the current turn’s reply and retain a content-free origin receipt for ordinary tasks. | [last-chat-reply.ts](../apps/desktop/src/main/opencode/last-chat-reply.ts) |
| R22 | Reassemble split CLI events and detect incomplete or lost tool events. | [stream-parser.ts](../apps/desktop/src/main/opencode/stream-parser.ts) |
| R23 | Recognize failed tools even when their transport completed successfully. | [tool-outcome.ts](../apps/desktop/src/main/opencode/tool-outcome.ts) |
| R24 | Continue a Build after a diagnostic shell failure. Repair a failed project check and rerun it in the same session and allowance. When a command may have partially applied, allow inspection and hold a duplicate execution for review. | [Build recovery](../apps/desktop/src/main/opencode/build-action-recovery.ts) · [Windows CLI regression tests](../apps/desktop/__tests__/integration/main/opencode/build-budget-transport.integration.test.ts) |
| R25 | Detect repeated actions using arguments and observed outcomes so productive progress can continue. | [adapter.ts](../apps/desktop/src/main/opencode/adapter.ts) |
| R26 | Reuse the original checkpoint, allowance and pending work when continuing after an interruption. | [task-resume-preparation.ts](../apps/desktop/src/main/runtime/task-resume-preparation.ts) |
| R27 | Keep missing deliverables or pending human review visibly incomplete. | [task-manager.ts](../apps/desktop/src/main/opencode/task-manager.ts) |
| R28 | Inspect saved session integrity and pause for recovery when the stored state is damaged. | [session-integrity.ts](../apps/desktop/src/main/opencode/session-integrity.ts) |

## Coordination, tools and context

| Item | Behavior | Implementation or test |
| --- | --- | --- |
| A01 | Keep simple work in the parent and compare opt-in direct and delegated Build observations. | [recorded-builds.ts](../apps/desktop/src/main/services/harness-lab/recorded-builds.ts) |
| A02 | Assign required outputs and inputs and report measurable criterion coverage and duplicate assignments. | [recorded-builds.ts](../apps/desktop/src/main/services/harness-lab/recorded-builds.ts) |
| A03 | Persist prerequisites and wait for accepted evidence before releasing dependent work. | [subagent-dependencies.ts](../apps/desktop/src/main/services/subagents/subagent-dependencies.ts) |
| A04 | Bind actual child operations and their results to their authenticated parent task. | [node-tools-api.ts](../apps/desktop/src/main/node-tools-api.ts) |
| A05 | Rank available specialists by fit for the requested role and tool requirements. | [subagent-assignment.ts](../apps/desktop/src/main/services/subagents/subagent-assignment.ts) |
| A06 | Enforce admission, nesting and concurrency limits, including work waiting on dependencies. | [subagent-spawn.ts](../apps/desktop/src/main/services/subagents/subagent-spawn.ts) |
| A07 | Check observed changes against file ownership before accepting child work. | [subagent-ownership.ts](../apps/desktop/src/main/services/subagents/subagent-ownership.ts) |
| A08 | Forward authorized attachments and selected, attributed sibling context. | [subagent-shared-context.ts](../apps/desktop/src/main/services/subagents/subagent-shared-context.ts) |
| A09 | Join completed child work and retrieve a bounded page of its report. | [subagent-report-page.ts](../apps/desktop/src/main/services/subagents/subagent-report-page.ts) |
| A10 | Evaluate each declared child output against its own evidence. | [subagent-output-evidence.ts](../apps/desktop/src/main/services/subagents/subagent-output-evidence.ts) |
| A11 | Surface incompatible evidence and request review before dependent work accepts it. | [subagent-evidence-conflicts.ts](../apps/desktop/src/main/services/subagents/subagent-evidence-conflicts.ts) |
| A12 | Carry state into replacement assignments and compare observed recovery and restart costs. | [recorded-builds.ts](../apps/desktop/src/main/services/harness-lab/recorded-builds.ts) |
| A13 | Compare the shipped tool descriptions with example-rich descriptions on labeled tool choices. | [tool-choice.ts](../apps/desktop/src/main/services/harness-lab/tool-choice.ts) |
| A14 | Validate arguments against the advertised schema before dispatch and preserve supported aliases. | [tool-catalog.ts](../apps/desktop/skills/shared/tool-catalog.ts) |
| A15 | Exercise full and deferred tool exposure by enabling and invoking the shipped tools against local fixtures. | [tool-preflight.ts](../apps/desktop/src/main/services/harness-lab/tool-preflight.ts) |
| A16 | Compare result adjacency with a bounded recent-evidence index and retrieve an original by session and call. | [build-budget-transport.integration.test.ts](../apps/desktop/__tests__/integration/main/opencode/build-budget-transport.integration.test.ts) |
| A17 | Bind tool calls to the task, agent and recipient and revoke the capability on cancellation. | [scoped-node-bridge.unit.test.ts](../apps/desktop/__tests__/unit/main/services/subagents/scoped-node-bridge.unit.test.ts) |
| A18 | Represent repetitive runtime result rows compactly while preserving diagnostics, cursor and original evidence. | [request-guards.ts](../apps/desktop/src/main/opencode/request-guards.ts) |
| A19 | Select readable, enabled task-specific playbooks and measure selection using labeled cases. | [skill-relevance.ts](../apps/desktop/src/main/services/skill-relevance.ts) |
| A20 | Route an approved playbook using the model revision, task family and available capabilities. | [playbook-route.ts](../apps/desktop/src/main/services/harness-lab/playbook-route.ts) |
| A21 | Retest the same candidate and held-out cases on another model under separate approval. | [model-comparison.ts](../apps/desktop/src/main/services/harness-lab/model-comparison.ts) |
| A22 | Change a candidate’s Build instructions independently of user playbooks and hold the model fixed. | [lab.ts](../apps/desktop/src/main/services/harness-lab/lab.ts) |
| A23 | Stage an allowlisted workflow from a completed, consented Build for review. | [playbook-export.ts](../apps/desktop/src/main/services/harness-lab/playbook-export.ts) |
| A24 | Check static exposure, then compare the outcome with a real MCP invocation and seeded missing capabilities. | [tool-preflight.ts](../apps/desktop/src/main/services/harness-lab/tool-preflight.ts) |
| A25 | Verify the intended destination, chunks and attachment identity. Keep a receipt for confirmed uploads and pause on an uncertain acknowledgment. | [connector-delivery.ts](../apps/desktop/src/main/services/connector-delivery.ts) |

## Experiments

| Item | Behavior | Implementation or test |
| --- | --- | --- |
| M01 | Pin immutable local solver weights and identify hosted model aliases as observational. | [solver.ts](../apps/desktop/src/main/services/harness-lab/solver.ts) |
| M02 | Generate synthetic cases for ordinary evidence work, multi-turn file work and candidate-specific tool choices or layouts. | [evaluation.ts](../apps/desktop/src/main/services/harness-lab/evaluation.ts) |
| M03 | Grade each criterion independently, including artifacts and tool traces when required. | [trial-workspace.ts](../apps/desktop/src/main/services/harness-lab/trial-workspace.ts) |
| M04 | Identify the baseline and compare it with a distinct candidate using the same case manifest. | [lab.ts](../apps/desktop/src/main/services/harness-lab/lab.ts) |
| M05 | Collect criterion-level failures from development cases for subsequent proposals. | [proposals.ts](../apps/desktop/src/main/services/harness-lab/proposals.ts) |
| M06 | Capture before and after filesystem evidence inside disposable trial workspaces. | [trial-workspace.ts](../apps/desktop/src/main/services/harness-lab/trial-workspace.ts) |
| M07 | Retain ordered calls, outcomes, errors and retries for multi-turn workspace cases. | [trial-workspace.ts](../apps/desktop/src/main/services/harness-lab/trial-workspace.ts) |
| M08 | Keep bounded trial history and make earlier development outcomes available to the proposer. | [proposals.ts](../apps/desktop/src/main/services/harness-lab/proposals.ts) |
| M09 | Build a bounded proposal evidence bundle from rubrics, files, trace steps and trial history. | [proposals.ts](../apps/desktop/src/main/services/harness-lab/proposals.ts) |
| M10 | Identify repeated development-set failures with references to the original observations. | [proposals.ts](../apps/desktop/src/main/services/harness-lab/proposals.ts) |
| M11 | Generate a scoped proposal with a hypothesis, an alternative, success criteria and a possible regression. | [proposals.ts](../apps/desktop/src/main/services/harness-lab/proposals.ts) |
| M12 | Prepare a distinct candidate and bind approval to its reviewed contents. | [lab.ts](../apps/desktop/src/main/services/harness-lab/lab.ts) |
| M13 | Run the same cases through both arms and score them independently. | [lab.ts](../apps/desktop/src/main/services/harness-lab/lab.ts) |
| M14 | Repeat paired cases and report reproducibility and variance. | [statistics.ts](../apps/desktop/src/main/services/harness-lab/statistics.ts) |
| M15 | Report pooled criterion passes and their denominators. | [statistics.ts](../apps/desktop/src/main/services/harness-lab/statistics.ts) |
| M16 | Report fully successful tasks separately from partially satisfied criteria. | [statistics.ts](../apps/desktop/src/main/services/harness-lab/statistics.ts) |
| M17 | Report paired gains, losses and ties against the incumbent. | [statistics.ts](../apps/desktop/src/main/services/harness-lab/statistics.ts) |
| M18 | Use a declared held-out gain threshold, consistency over repeats and family-level uncertainty. | [evaluation.ts](../apps/desktop/src/main/services/harness-lab/evaluation.ts) |
| M19 | Record inconclusive trials without replacing an incumbent. | [lab.ts](../apps/desktop/src/main/services/harness-lab/lab.ts) |
| M20 | Allow separate promotion of an eligible result as the next experimental baseline. | [lab.ts](../apps/desktop/src/main/services/harness-lab/lab.ts) |
| M21 | Use experiment, token and no-gain limits for successive generations. | [lab.ts](../apps/desktop/src/main/services/harness-lab/lab.ts) |
| M22 | Withhold held-out evidence from the proposer and release confirmation results separately. | [lab.ts](../apps/desktop/src/main/services/harness-lab/lab.ts) |
| M23 | Report measured tokens, missing usage, latency percentiles, retry counts and proposal costs. | [statistics.ts](../apps/desktop/src/main/services/harness-lab/statistics.ts) |
| M24 | Expose per-family regressions and block promotion on lost required criteria. | [statistics.ts](../apps/desktop/src/main/services/harness-lab/statistics.ts) |
| M25 | Recompute stored synthetic scores offline and verify the manifest, evaluator and evidence hashes. | [lab.ts](../apps/desktop/src/main/services/harness-lab/lab.ts) |
| M26 | Compare the installed policy, two isolated changes and their combination before attributing an interaction. | [source-ablation.ts](../apps/desktop/src/main/services/harness-lab/source-ablation.ts) |
| M27 | Distinguish task failure, unavailable infrastructure, policy denial, invalid grader, timeout and inconclusive evidence. | [lab.ts](../apps/desktop/src/main/services/harness-lab/lab.ts) |

## Engineering and release controls

| Item | Behavior | Implementation or test |
| --- | --- | --- |
| E01 | Opt in per workspace and agent, expire the grant and revoke it for future tasks. | [lab.ts](../apps/desktop/src/main/services/harness-lab/lab.ts) |
| E02 | Run candidate code under a restricted identity in an isolated Windows Sandbox. Check availability before starting. | [local-runner.ts](../apps/desktop/src/main/services/harness-lab/local-runner.ts) |
| E03 | Keep provider credentials in the trusted broker and out of candidate execution. | [solver.ts](../apps/desktop/src/main/services/harness-lab/solver.ts) |
| E04 | Disable guest networking and host integration. Bound synthetic workspace operations. | [local-runner.ts](../apps/desktop/src/main/services/harness-lab/local-runner.ts) |
| E05 | Exclude Incognito and require a separate grant before observing ordinary Build runs. | [recorded-builds.ts](../apps/desktop/src/main/services/harness-lab/recorded-builds.ts) |
| E06 | Keep fixture content below the trusted solver policy. Only supported structured actions may affect synthetic files. | [trial-workspace.ts](../apps/desktop/src/main/services/harness-lab/trial-workspace.ts) |
| E07 | Keep grading, expected outcomes and the holdout policy under host control. | [lab.ts](../apps/desktop/src/main/services/harness-lab/lab.ts) |
| E08 | Limit candidate code to the installed compaction policy and limit deployed changes to reviewed configuration fields. | [local-runner.ts](../apps/desktop/src/main/services/harness-lab/local-runner.ts) |
| E09 | Hash and store baseline and candidate versions, case manifests and associated evidence. | [workspace-versions.ts](../apps/desktop/src/main/services/harness-lab/workspace-versions.ts) |
| E10 | Enforce request, time and token limits, reserve before dispatch, and reconcile reported usage. | [lab.ts](../apps/desktop/src/main/services/harness-lab/lab.ts) |
| E11 | Resume at settled pair boundaries. Preserve ambiguous reservations across process restart. | [lab.ts](../apps/desktop/src/main/services/harness-lab/lab.ts) |
| E12 | Gate candidates on ordinary product checks, including privacy, undo, budget and actual tool invocation. | [product-gates.ts](../apps/desktop/src/main/services/harness-lab/product-gates.ts) |
| E13 | Bind human approval to the experiment and require a separate decision for workspace deployment. | [HarnessLabPanel.tsx](../apps/desktop/src/renderer/components/build/HarnessLabPanel.tsx) |
| E14 | Activate the exact reviewed version in a SQLite transaction, with generation checks. | [workspace-versions.ts](../apps/desktop/src/main/services/harness-lab/workspace-versions.ts) |
| E15 | Restore a previous workspace version and preserve each running task’s pinned version during ordinary rollback. | [workspace-versions.ts](../apps/desktop/src/main/services/harness-lab/workspace-versions.ts) |
| E16 | Maintain a local audit trail and verify its integrity when exporting decisions. | [audit.ts](../apps/desktop/src/main/services/harness-lab/audit.ts) |
| E17 | Limit exposure to three matched task pairs before expansion and restore the prior version on a measured regression. | [rollout.ts](../apps/desktop/src/main/services/harness-lab/rollout.ts) |

Workboard can bind an external criterion to a successful GitHub Actions run or an approved GitHub pull request. Link the run or pull request, then save the item. The Workboard compares the remote result to the clean HEAD of a Build workspace associated with the same project and GitHub origin. A new run attempt or a changed approval invalidates the previous review. Other URLs can be kept for reference. To use different CI systems as completion evidence, attach a recorded Build test or a completed Workboard review. [Workboard evidence](../apps/desktop/src/main/services/workboard-external-evidence.ts)

## What the measurements establish

- In a labeled proposal fixture, all three reported recurring failures matched their intended criteria and all six references resolved to the failed baseline observation. A single miss, held-out results and candidate-only errors produced zero diagnoses. These results cover attribution to a failed criterion. Establishing its cause requires a comparison. [Proposer checks](../apps/desktop/__tests__/unit/main/services/harness-proposals.unit.test.ts)
- In ten source-selection cases, Build selected eight of eight required inputs, paused on all three ambiguous requests and allowed all seven unambiguous ones. Two scripted, unnecessary probes reached disk. The guard withheld the same-name distractor and the unrelated document with a different filename. The drift fixture also checks the immediate shell result and recognized reference paths. [Source-read measurements](build-scope-verification.md)
- In 14 labeled source and edit cases, Build detected all seven distractors and accepted all seven legitimate actions. Median detection delay was one check boundary. [Fixture and methodology](build-scope-verification.md)
- On a scripted runtime-log request, deferred exposure reduced initial schema size from 4,031 to 1,520 UTF-8 bytes with standard descriptions, and from 4,503 to 1,864 bytes with examples. The full tool set required zero restarts and the deferred set required one. Both returned the same requested rows. This experiment measured bytes and invocation behavior. It did not estimate provider tokens saved on arbitrary tasks. [Executable comparison](../apps/desktop/__tests__/integration/main/opencode/harness-tool-preflight.integration.test.ts)
- The bundled CLI was exercised with a loopback provider, including a real MCP call, retrieval of the original result, physical provider retries and preservation of token reservations. A manual comparison uses its approved experiment budget. An automated series shares one approved cap across its rounds. [CLI wire tests](../apps/desktop/__tests__/integration/main/opencode/build-budget-transport.integration.test.ts)
- Named Workboard reviewers provide local attestations. Matched ordinary Build runs are observational. The lab tests candidate source changes to one compaction policy. You can apply an eligible prompt or settings change individually or enable automatic application of eligible winners for that workspace, agent and model. Code experiments remain inside Windows Sandbox.

## Windows verification of the current working copy

On 7 December 2026 the Windows 10 Pro checkout passed 1,127 unit tests, 624 integration tests and 27 Electron end-to-end tests. Twelve integration cases were skipped. The production renderer, Electron main process and preload bundled successfully. The native Build and Chat task checks ran the installed Windows CLI with a loopback provider. A fresh Electron profile reached the Harness Lab controls, with spending disabled while no solver was selected.

The source-policy tests exercised nine public examples and twelve seeded holdouts with a simulated worker. Executing a candidate inside a native Windows 11 Sandbox remains a separate release check. The earlier installer and portable predate this working copy.

## Historical v0.6.4 Windows verification

These installation and upgrade results apply to the earlier v0.6.4 preview. The following checks ran on Windows 10 Pro x64, build 19045, with fresh application profiles.

On 7 December 2026 the full desktop unit suite passed 1,007 tests. The integration suite passed 618, with 12 platform-specific cases skipped. All 27 Electron end-to-end tests passed, including a Workboard card backed by a committed fixture, three executed checks and two named reviewers. The production desktop build and desktop and shared TypeScript checks passed.

| What ran | Result |
| --- | --- |
| Everyday Build through the packaged UI | Submitted “improve this app” for a three-file project. The review offered three changes. Edited the proposed change, criterion and required text, then selected **Back to prompt**. The original draft returned. The loopback provider saw zero requests, zero tasks started, and file hashes, lengths and modification times matched the initial workspace. |
| Ambiguous Build inputs through the packaged UI | Asked for a summary of one of two named files, then requested an unnamed spreadsheet. Both opened source selection. A missing replacement path was rejected. Cancelling preserved the drafts with zero new tasks, provider requests or workspace events. |
| Portable launcher | Launched the packaged app, opened Harness lab through the Build UI, reviewed a candidate and revoked consent. |
| NSIS installer payload | Extracted independently. Compared the executable, application archive, bundled Node and MCP files, then launched this copy in its own Electron process. |
| Product safeguards in both packages | Passed the allowed-settings check, packaged tool invocation, Incognito isolation, cached-history budget refusal, edit-preserving Undo and required-output completion checks. |
| Experiment and replay in both packages | Two loopback provider responses reported 18 tokens per comparison. Each comparison settled all reservations, refused the next over-budget request, and reproduced its scores offline. |
| Unavailable isolated runner | Both packages refused the code trial on this host before a model request. |
| Evidence across packaged versions | Opened independent copies of one pre-release fixture profile in two 0.6.4 builds. Both preserved the same trial ID, raw observations, pinned model, scores, call receipts, token ledger and audit prefix. The build with the original grader reproduced the old scores offline. The newer grader refused to rescore that trial and reproduced its own fresh trials. Substituting a trial ID or mismatching raw evidence failed verification. [Independent evidence verifier](../apps/desktop/scripts/windows-harness-evidence.cjs) |

Outstanding release checks are a clean NSIS installation, an in-place upgrade from the prior release, and successful candidate execution inside a Windows 11 Sandbox. The native workflow requires the labeled self-hosted Windows runner. The local packages are unsigned. [Upgrade workflow](../.github/workflows/windows-upgrade.yml) · [Native acceptance workflow](../.github/workflows/windows-harness-native.yml) · [Microsoft Windows Sandbox CLI](https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-cli)
