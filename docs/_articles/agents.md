## Give each agent a role

In **Settings → Agents**, create a persona and give it a recognisable name. Set its folder, instructions and model. A selected model here overrides the global choice. Review tool access before enabling automation.

Try a writer who drafts release notes and a reviewer who checks each claim against project files. If the reviewer only needs to check facts, give it read-only access.

## Delegate a specific question

Enable subagents for the coordinating agent. Choose allowed helpers, required tools and limits on concurrent work. Then ask:

> Ask a reviewer to check the draft against the changelog. Have them list unsupported statements and cite the relevant entries. Leave the files unchanged.

## Review a subagent’s work

Open **Subagents**, find the assignment and open its transcript. Check the result, ask a follow-up or stop work that is no longer needed. For parallel coding work, give each helper distinct files to reduce conflicting edits.

If no eligible helper is available, check which helpers the lead agent is allowed to use and whether they have the required tools. [Review configuration](/guides/configuration/).
