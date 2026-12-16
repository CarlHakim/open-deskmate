---
name: ask-user-question
description: Ask a desktop user to choose a direction when the current task needs their input.
---

# Ask the desktop user

Use `ask-user-question_ask` when a material constraint or preference prevents you from choosing a sensible default. Give one short question and two to four distinct options with descriptions of their consequences. The card also accepts a custom answer. Use `multiSelect` only when choices can apply together.

The tool returns an `answered` receipt with `selectedOptions` or `customText`. Continue the current task using that answer. If the user skips the question or the request times out, continue only where their input is unnecessary. Explain any unresolved decision.

Keep required file and tool permissions in their normal approval flow. If the question tool is unavailable, ask in the assistant answer and wait for a follow-up.
