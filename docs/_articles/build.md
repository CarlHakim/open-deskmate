## Choose the right folder

Open Build Mode and check **Project & Workspace**. It has its own folder selection. **Use this folder in Chat** lets you deliberately share that choice with Chat. Assign a project separately if you want to track costs.

## Agree on a result

For open-ended improvements, review the proposed scope and how the agent plans to verify it. A more precise request might be:

> Check the homepage at mobile width. Fix the navigation if it wraps. Show a before-and-after comparison and run the existing tests.

Inspect the proposal before accepting changes. Keep the preview open or switch to **Focus** for more room.

## Watch the task allowance

Open the allowance at the bottom of the AI Build Operator. It counts input, cached history and output. A request can pause before it starts if the estimate exceeds the remaining allowance. Review the amount and choose whether to increase it and resume. Unlimited removes the task cap. Provider quotas and [project budgets](/guides/budgets/) still apply.

## Verify the work

1. Start the preview and reproduce the original issue. Try the desktop and mobile layouts.
2. Expand the Build report to inspect the recorded checks. A written claim alone does not establish a pass.
3. Review the [changed files and Git diff](/guides/git/). Inspect conflicts before using checkpoint undo, particularly if you also edited a file.

An agent can try a different approach after a routine failure. If a task still needs attention, [check the recovery guide](/guides/troubleshooting/).
