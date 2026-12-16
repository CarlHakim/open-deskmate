export const collections = {
  features: [
    'Features',
    'Explore the workspace',
    'See how Chat, Build and project tools fit together. Open a guide for examples and screenshots.',
  ],
  integrations: [
    'Integrations',
    'Connect your tools',
    'Choose a model, find an app or connect a messaging account. Each guide explains setup, available actions and an example to try.',
  ],
  guides: [
    'Documentation',
    'Help centre',
    'Install OpenDeskMate, choose your model and follow a worked example. Search by a feature, a connector or a question.',
  ],
};
// path, heading, summary, Markdown source, relevant tour image
export const articles = [
  [
    'features/chat-mode',
    'Chat Mode',
    'Work with local files, revisit conversations and turn part of an answer into a task.',
    'chat',
    'chat-mode',
  ],
  [
    'features/build-mode',
    'Build Mode',
    'Choose a folder, agree on the scope and verify changes in a live preview.',
    'build',
    'build-mode',
  ],
  [
    'features/interactive-answers',
    'Interactive answers',
    'Try a chart, calculator and workflow diagram, then explore the 20 ways to work with an answer.',
    '../rich-answers',
  ],
  [
    'features/agents',
    'Agents and subagents',
    'Give each assistant its own role. Delegate part of a task and inspect the result.',
    'agents',
    'subagents',
  ],
  [
    'features/automations',
    'Automations',
    'Plan recurring work, preview a schedule and check a delivery before relying on it.',
    'schedule',
  ],
  [
    'features/harness-lab',
    'Harness Lab',
    'Compare changes to the way an agent works using repeatable trials, limits and rollback.',
    '../harness-lab',
  ],
  [
    'features/project-management',
    'Project management',
    'Organise work by client or project and follow delivery on the Workboard.',
    'projects',
    'project-work',
  ],
  [
    'integrations/models',
    'AI models',
    'Choose between a local model, a provider API key and a supported subscription.',
    'models',
  ],
  [
    'guides/getting-started',
    'Getting started',
    'Install the Windows app and complete a first task using sample data.',
    'start',
  ],
  [
    'guides/configuration',
    'Configuration',
    'Set the workspace, model and permissions for each agent.',
    'config',
    'settings',
  ],
  [
    'guides/tutorials',
    'Tutorials',
    'Try three workflows using sample data, a local project and a connected account.',
    'tutorials',
  ],
  [
    'guides/privacy',
    'Privacy and security',
    'Understand where your data goes, how Incognito works and which actions require approval.',
    'privacy',
  ],
  [
    'guides/troubleshooting',
    'Troubleshooting',
    'Find the cause of a missing model, a paused Build, an empty preview or a missing message.',
    'fixes',
  ],
  [
    'guides/connect-apps',
    'Connect an app',
    'Set up accounts and choose what each agent can do.',
    'help:settings/app-connectors',
  ],
  [
    'guides/connect-messaging',
    'Connect a messenger',
    'Manage senders, conversations, contacts, replies and scheduled messages.',
    'help:settings/messaging-connectors',
  ],
  [
    'guides/budgets',
    'Budgets and usage',
    'Track project usage and estimated costs across chats and builds.',
    'help:project-budgets-and-usage',
    'project-management-page',
  ],
  [
    'guides/scrapbook',
    'Project Scrapbook',
    'Collect reusable material and find it again in the right project.',
    'help:project-scrapbook',
  ],
  [
    'guides/git',
    'Changes and Git',
    'Inspect proposed edits, review differences and prepare a commit.',
    'help:changes-and-git',
  ],
  [
    'guides/ollama',
    'Local models',
    'Choose Ollama and check the connection to your local model.',
    'help:local-models-and-ollama',
  ],
];
export const screenshots = {
  'build-mode': [
    'Build Mode',
    'Preview the running project beside its files and checks.',
    [
      [8, 28, 'Explorer', 'Browse the selected workspace and see changed files.'],
      [36, 48, 'Live preview', 'Check layouts here while you work.'],
      [77, 40, 'AI Build Operator', 'Read the result, ask a follow-up or inspect a chart.'],
    ],
  ],
  'chat-mode': [
    'Chat Mode',
    'Explore the conversation and its interactive results.',
    [
      [8, 37, 'Sidebar', 'Return to pinned chats, projects and recent conversations.'],
      [46, 50, 'Answer', 'Change the chart type, show the data table or export the result.'],
      [76, 91, 'Composer', 'Review your draft before sending it.'],
    ],
  ],
  'project-work': [
    'Workboard',
    'Follow a project across its Kanban columns.',
    [
      [78, 8, 'Views', 'Switch between Table, Kanban, Timeline and Calendar.'],
      [11, 48, 'Cards', 'Open a work item to check its details and progress.'],
    ],
  ],
  'project-management-page': [
    'Projects',
    'Track the owner, due date and usage for a project.',
    [
      [25, 28, 'Projects', 'Select a project to see its details.'],
      [55, 43, 'Project tools', 'Review the budget, open the Workboard or browse saved items.'],
    ],
  ],
  settings: [
    'Agents',
    'Manage the selected persona and its workspace.',
    [
      [12, 53, 'Settings', 'Select Agents to manage the available personas.'],
      [60, 46, 'Agent controls', 'Review model, tool access, workspace and instructions.'],
    ],
  ],
  subagents: [
    'Subagents',
    'Inspect the agents working on individual assignments.',
    [
      [38, 28, 'Search', 'Narrow the list by task, label or agent.'],
      [83, 47, 'Run controls', 'Open a run to review the work and follow up.'],
    ],
  ],
};
