## Choose the right folder

Open Build Mode and check **Project & Workspace**. Build Mode and Chat Mode can use different folders. Choose **Use this folder in Chat** to make Chat use the current Build folder too. Assign a project separately if you want to track costs.

## Tell the agent what to change and how to check it

For open-ended improvements, review the proposed scope and how the agent plans to verify it. A more precise request might be:

> Check the homepage at mobile width. Fix the navigation if it wraps. Show a before-and-after comparison and run the existing tests.

Inspect the proposal before accepting changes. Keep the preview open or switch to **Focus** for more room.

## Set a token limit for the task

Select the token allowance at the bottom of the AI Build Operator. Tokens are units of model input and output. The task total includes your prompt, earlier messages sent again from the cache, tool results and the model’s replies. A request can pause before it starts if the estimate exceeds the remaining allowance. Review the amount and choose whether to increase it and resume. Unlimited removes the task cap. Provider quotas and [project budgets](/guides/budgets/) still apply.

## Verify the work

1. Start the preview and reproduce the original issue. Try the desktop and mobile layouts.
2. Expand the Build report to inspect the recorded checks. Check which tests actually ran and whether they passed.
3. Review the [changed files and Git diff](/guides/git/). Inspect conflicts before using checkpoint undo, particularly if you also edited a file.

An agent can try a different approach after a routine failure. If a task still needs attention, [check the recovery guide](/guides/troubleshooting/).
