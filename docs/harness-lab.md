# Harness Lab on Windows

Open **Build Mode**, choose an agent and project folder, and expand **Harness lab** in the project sidebar, just above **Project settings & presets**. Select **Enable for this workspace**. The panel shows the selected solver and enrollment expiry. Enrollment lasts 30 days.

## Run an automated series

1. Open **Automated experiments** and expand **Candidate hypotheses**. Each entry shows its proposed change and evidence source. The local proposer can append Build instructions, adjust the tool output line limit, try tool descriptions with examples, or move recent tool evidence closer to the next decision.
2. Set the **Total token limit**, **Maximum generations** and the number of consecutive generations without a gain that should stop the series. Choose **Review series**. Review the selected model and endpoint, proposed edits, limits and stop conditions. Preparing the series uses zero model tokens.
3. Choose **Approve up to … tokens and start**. One approval covers every generation, including both versions and repeated evaluations. The account behind the selected provider supplies the tokens. Local Ollama can verify a fixed weight revision. Supported hosted MiniMax connections produce observational results because the Lab cannot verify an immutable revision.
4. Open individual trial results to inspect rubric scores, changes, observations, elapsed time, token use and product safeguards. Each generation evaluates its own baseline and candidate on the same fixtures, with two repetitions in alternating order. A qualifying winner becomes the next experimental baseline. The next generation uses a fresh case seed.

The proposer itself uses zero model tokens. It distinguishes findings from consented ordinary Builds, failures on synthetic development cases, and independent exploration. For ordinary Build evidence, open **Compare recorded Builds** and select **Record future Build metrics locally**. The proposer receives counters and opaque references from completed runs for this workspace, agent and model. Incognito runs are excluded. Search hypotheses based on a recorded failure still need to pass the synthetic evaluation.

The spending display distinguishes **used** tokens from **reserved** tokens. Before each call, the runner reserves a conservative upper bound for input and reply, including cached input. Confirmed lower usage releases unused capacity. Each generation divides its available allowance between its two versions. Once the remaining allowance cannot safely fund a request, the runner stops. A provider interruption can leave an outstanding reservation when the provider did not confirm usage.

The series also stops at the generation limit, the consecutive no-gain limit, or when it exhausts distinct hypotheses. A failed gate, invalid result, model change or lost consent prevents further generations. **Cancel series** stops further calls. Closing the app pauses the series. Reopening the app requires **Resume with remaining allowance**. An interrupted or unconfirmed call that cannot be safely reconciled ends the series and keeps its reservation.

## Use a winner in Build Mode

Selecting a winner as the next experimental baseline changes future comparisons inside the Lab. To try an eligible result on ordinary Build tasks, open the trial and choose **Approve for future Build tasks here**.

For unattended deployment of subsequent eligible winners, select **Automatically apply qualified prompt and settings changes for this workspace, agent and pinned model until enrollment expires**. This optional grant applies only while the recorded parent version, model revision, workspace and agent still match. An app or grader update requires a new deployment grant and qualifying evidence for that version. The Lab reruns current product safeguards before deployment. An already sampling rollout takes precedence. Further winners can still become experimental baselines and remain available for review. Source experiments and controlled delegation comparisons require a separate release or product decision.

On deployment, the app compares three pairs of ordinary Build tasks with matching output types on the approved and previous versions. Two paired deliverable regressions trigger rollback. All three pairs doubling in latency or token use also trigger rollback when each increase reaches 10 seconds or 1,024 tokens respectively. Until it has enough matching tasks the canary stays open. It creates no extra model requests. **Restore previous workspace version** rolls back manually and revokes the standing deployment grant. Turning off Lab enrollment revokes the workspace grant for future Builds.

## Compare solo and delegated work

Choose **Solo versus delegated Build** in the **Candidate** menu. Select a pinned local Ollama model, review the overall token allowance, then approve the trial. A solo worker and a supervisor with scoped child workers receive clean copies of the same synthetic workspace and equal per-task token shares. Supervisor and child usage count toward the delegated share. Both arms run the simple, separable and deliberately interrupted tasks twice under the shared experiment deadline.

Look at the independently checked deliverables and replayable workspace evidence alongside total tokens, elapsed time and tokens per successful task. Unsuccessful attempts still count toward total cost. The display distinguishes when an answer became available from when it was actually shown in a visible Lab panel. The controlled comparison produces evidence for a coordination decision. It does not activate a new workspace configuration.

To compare two actual past runs, open **Compare recorded Builds**, select the recorded runs and choose **Compare runs**. The panel explains any mismatched task contracts, starting states, models, allowances or recovery conditions. These measurements reflect the runs you selected.
