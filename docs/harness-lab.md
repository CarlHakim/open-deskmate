# Harness Lab on Windows

Harness Lab tests changes to the instructions and tools that guide an agent. For example, it can compare two ways to show the agent a failed test and measure which one helps it fix the problem with fewer tokens. The model itself stays the same.

## Enable the Lab for a project

Open **Build Mode**, choose an agent and project folder, and expand **Harness lab** above **Project settings & presets**. Select **Enable for this workspace**. The panel shows which model will run the tasks and when access expires. The Lab stays enabled for 30 days.

## Compare a proposed change with the current setup

A **generation** is one round of testing. The **baseline** is the current reference setup. The **candidate** is a proposed change.

1. Open **Automated experiments → Candidate hypotheses**. Review each proposal and the evidence behind it. The Lab can add Build instructions, limit the number of lines returned by a tool, add examples to tool descriptions or show recent tool results closer to the next decision.
2. Set the **Total token limit**, **Maximum generations** and how many rounds without improvement should end the experiment. Choose **Review series**. Check the model, provider address, proposed changes and limits. Preparing proposals and reviewing the plan use no model tokens.
3. Choose **Approve up to … tokens and start**. This authorises the entire series, including repeat tests of both setups. Usage counts against the selected provider account.
4. Open a trial to compare scores, completed work, elapsed time, token use and safety checks. The Lab runs both versions twice on the same test tasks, alternating their order. A qualifying winner becomes the baseline for the next round, which uses new test data.

With a local Ollama model, the Lab can verify that the exact model version stays fixed. With supported hosted MiniMax models, the Lab cannot verify that the provider kept the same version throughout the trial. Treat those results as observations.

## Use evidence from your own Builds

Open **Compare recorded Builds** and select **Record future Build metrics locally**. The Lab uses counts and reference IDs from completed runs for this workspace, agent and model. It excludes Incognito runs. A problem in your own Build can suggest a change, but the change still has to pass separate tests on sample projects.

To compare past runs directly, select two recorded Builds and choose **Compare runs**. Check for differences in goals, starting files, models, allowances and recovery steps before attributing a result to a change in instructions.

## Understand token reservations and pauses

**Used** tokens are confirmed usage. **Reserved** tokens cover a request that may still consume part of your allowance. Before each call, the Lab sets aside enough for input, cached history and a reply. Once the provider confirms usage, the Lab releases the unused portion. Each round shares its allowance between the two versions.

Testing stops if the remaining allowance cannot cover the next request, a limit is reached, there are no new proposals, a safety check fails, a result is invalid, the model changes or permission expires. An interrupted request can leave tokens reserved if the provider cannot confirm usage. If the Lab cannot resolve that uncertainty, it ends the series.

Choose **Cancel series** to stop further calls. Closing the app pauses the series. After reopening, choose **Resume with remaining allowance** to continue.

## Apply a tested change to normal Build tasks

A winning result initially affects comparisons inside the Lab. To use an eligible change in your project, open the trial and choose **Approve for future Build tasks here**.

For automatic updates, select **Automatically apply qualified prompt and settings changes for this workspace, agent and pinned model until enrollment expires**. This setting covers eligible prompts and settings while the starting configuration, model version, workspace and agent still match. Changes to source code and comparisons of delegation strategies require separate decisions.

The Lab checks safeguards again before applying a change. If it is still monitoring an earlier update, a new winner can guide experiments but must wait before it can affect normal work. Updating the app or the scoring system requires fresh tests and permission.

## Restore an earlier configuration

The app monitors three pairs of ordinary Build tasks with matching output types, comparing work under the previous and updated configurations. It waits for matching tasks without making extra model requests. It automatically restores the previous version if any of these conditions apply.

- The quality of the requested output drops in two pairs.
- All three pairs take at least twice as long, with an increase of at least 10 seconds each.
- All three pairs use at least twice as many tokens, with an increase of at least 1,024 tokens each.

Choose **Restore previous workspace version** to undo the change yourself and revoke permission for automatic updates. Disabling the Lab also revokes permission for future updates in that workspace.

## Compare one agent with a team

Choose **Solo versus delegated Build** in the **Candidate** menu. Select a local Ollama model fixed to one version, check the overall allowance and approve the trial.

One agent and a supervisor with helpers get separate copies of the same sample project and equal token allowances per task. The supervisor and its helpers share their allowance. Each setup runs simple tasks, tasks that can be split up and tasks with a deliberate interruption twice under the same deadline.

Compare the verified files, recorded steps, total tokens, time and tokens per successful task. Failed attempts count towards total cost. The display distinguishes when an answer was ready from when you could see it in the Lab. Running this comparison leaves your normal delegation settings unchanged.
