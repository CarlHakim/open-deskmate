## Compare ways to connect a model

| Connection | What you need | Where to start |
| --- | --- | --- |
| Hosted API | Your provider account and API key | Cloud providers in Model & API settings |
| ChatGPT subscription | An eligible Plus or Pro account | Cloud Providers → Subscriptions |
| Gemini subscription | Access to the Google AI Ultra pilot | Cloud Providers → Subscriptions |
| Local model | Ollama and a downloaded model | [Local models guide](/guides/ollama/) |

## Connect an API provider

Open **Settings → Model & API settings**. Choose a provider such as OpenAI, Anthropic, Google or xAI. Save the key in the credential field, select a model and test the connection. For a compatible custom provider, check the endpoint and exact model identifier.

## Check which model your agent uses

Open **Settings → Agents**. If the agent has its own model selection, it uses that model instead of the default. Test a short prompt first, then verify the model supports the tools needed for your project.

<!-- account-notes -->

## How provider limits and local budgets interact

The provider sets your account allowance. OpenDeskMate’s local token controls and estimates are separate. A local model can still call external services through enabled tools. [Review privacy settings](/guides/privacy/).
