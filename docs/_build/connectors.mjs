import { catalog } from './catalog.mjs';

const apps = {
  canva: 'Find a design, create one from a brand template or export it in a supported format.',
  dropbox: 'Browse folders, create a folder, upload a text file or delete a file or folder.',
  'email-triggers':
    'Check a webhook connection or send a test event to an email workflow. This connector does not read your inbox.',
  figma: 'Inspect a design, export selected layers as images or post a comment.',
  github: 'Read files, review pull requests, check workflow runs and open issues.',
  gmail: 'Search email, draft replies, send messages and organise your inbox with labels.',
  'google-calendar': 'Check availability and create, change or cancel calendar events.',
  'google-docs': 'Read a document, create a draft or change its text and formatting.',
  'google-drive': 'Find files, export Google documents, create folders and manage sharing.',
  'google-maps': 'Find places by name, look up coordinates or turn coordinates into an address.',
  'google-photos': 'Find photos and videos available to the connected app and create albums.',
  'google-sheets': 'Read cell ranges, append rows, update values and format worksheets.',
  'google-slides': 'Read a presentation, create a slide deck or update individual slides.',
  'google-tasks': 'Browse task lists, add tasks, edit them and mark them complete.',
  'microsoft-outlook': 'Find and send email, check upcoming events or invite people to a meeting.',
  miro: 'Find a board you can access or create a new board.',
  notion: 'Search pages, read their contents and update pages or databases.',
  obsidian: 'Find notes by filename, read Markdown files and save changes in a local vault.',
  onedrive: 'Browse files and folders by location or create a folder in OneDrive.',
  slack:
    'Ask a desktop agent to search Slack, read a thread or post a reply. To chat with the agent inside Slack, choose Slack messaging.',
  supabase: 'Read rows, insert records or update rows that match a filter in your project.',
  trello: 'Find boards, list their cards and create a card in a chosen list.',
  youtube: 'Find videos and channels, read available captions and add videos to playlists.',
};
const messagingSummaries = {
  bluebubbles: 'Use a BlueBubbles worker to exchange iMessages and search recent messages.',
  discord: 'Invite a bot to your server to answer messages, find recent discussions and share attachments.',
  googlechat: 'Let an agent reply in Google Chat spaces, read threads and check unread messages.',
  imessage: 'Connect an iMessage worker so your agent can send texts and search recent conversations.',
  line: 'Connect a LINE channel to send text and look up a contact or group.',
  matrix: 'Connect a Matrix account to read room history, follow threads and send files.',
  mattermost: 'Let your agent search channel history, follow threads and share files in Mattermost.',
  msteams: 'Connect a Microsoft Teams account to find chats, read recent messages and send updates.',
  'nextcloud-talk':
    'Connect Talk rooms to your agent. Reading recent messages and replying require the API server setting.',
  nostr: 'Connect a Nostr worker to send text and find contacts or conversations it has seen.',
  signal:
    'Send Signal messages through a provider service. Configure the sending number for replies and file uploads.',
  slack: 'Chat with your agent in Slack channels and threads. It can check unread messages and share files.',
  telegram: 'Chat with a bot, receive scheduled updates and reply to a particular delivery for context.',
  tlon: 'Connect a Tlon worker to exchange text with an agent and find known conversations.',
  whatsapp:
    'Connect a WhatsApp Business number to send updates. Set the phone number ID to enable replies, reactions and media.',
  zalo: 'Use a messaging worker to send updates through a Zalo Official Account.',
  zalouser: 'Use a messaging worker to exchange texts through a Zalo user account.',
};
const examples = {
  notion: 'Find pages about the launch and list their titles and links.',
  trello: 'List my boards and identify the board named Studio Notes.',
  obsidian: 'Find notes with “design” in the filename and show their vault paths.',
  github: 'List the repositories I can access and identify the ones updated this month.',
  slack: 'List accessible channels with “design” in their name.',
  dropbox: 'Show the folders at the top level of my account.',
  canva: 'Find designs matching “summer” and show the five most recent results.',
  onedrive: 'List the top-level folders and tell me whether there is a folder called Briefs.',
  supabase: 'Read five rows from the public products table and show their names.',
  'google-slides': 'Read the presentation with ID [presentation ID] and summarise the first three slides.',
  'google-tasks': 'List my task lists and show their IDs.',
  'google-sheets': 'Read range A1:D8 from spreadsheet [spreadsheet ID] and summarise the totals.',
  'google-docs': 'Read document [document ID] and list its section headings.',
  'google-drive': 'Find files matching “brief” and group them by file type.',
  'google-photos': 'Show the first five photos I can access through this connection.',
  'google-maps': 'Find the coordinates of Amsterdam Centraal station.',
  youtube: 'Search for videos about accessible typography and return five titles.',
  figma: 'Read file [file key] and list its top-level pages.',
  miro: 'List the boards I can access and identify the one named Research.',
  gmail: 'Find messages from the past week with “proposal” in the subject and list the senders.',
  'email-triggers': 'Check the trigger configuration without sending an event.',
  'google-calendar': 'List my events tomorrow in local time and flag overlaps.',
  'microsoft-outlook': 'List the most recent messages in my inbox and summarise the subjects.',
};
const auth = {
  oauth2:
    'Follow the provider guide in Setup. If registration is required, create an OAuth app with the provider and copy the callback address from Setup into it. Enter the client ID and any required secret in OpenDeskMate. Request only the permissions you need, then choose Save & connect or Connect OAuth and sign in.',
  local:
    'Select your local Obsidian vault. Use paths relative to the vault. Linked files, hidden folders and paths outside it are blocked.',
  pat: 'Create a personal access token with the required permissions. Enter it in the credential field and select Save secret.',
  'api-key': 'Enter the API key for the account in the credential field and select Save secret.',
  webhook:
    'Enter the receiving webhook URL. Testing the configuration does not send an event. Send test event can start a real workflow.',
};

export function connectorPages({ page, escape: e, card, filter }) {
  const all = [];
  for (const item of catalog) {
    const { name, id, actions, kind, guide } = item;
    const messaging = kind === 'messaging';
    const group = messaging ? 'Messaging' : 'Apps';
    const fullName = name + (id === 'slack' ? (messaging ? ' messaging' : ' app') : '');
    const path = 'integrations/' + kind + '/' + id;
    const setup = messaging
      ? guide.instructions
          .replace('the webhook below', 'the webhook URL shown in Setup')
          .replace('token here', 'token in Setup') +
        ' Enter the credential in the “' +
        guide.token +
        '” field and save it.'
      : id === 'trello'
        ? 'Enter both the Trello API key and a token for the account. Save the credentials in Setup.'
        : auth[item.authMethod];
    if (!setup || !actions.length || (!messaging && !examples[id]))
      throw Error('Missing connector content for ' + id);
    const title = fullName + ' connector';
    const prompt = messaging
      ? 'Using my ' + name + ' account, list the known conversations I can access. Do not send anything.'
      : 'Using my ' + name + ' connection, ' + examples[id][0].toLowerCase() + examples[id].slice(1);
    const second = messaging
      ? '<blockquote>Using my ' +
        e(name) +
        ' account, ask my saved contact “Project team” to choose between Tuesday and Thursday for the review. Show me the destination before sending.</blockquote>'
      : '';
    const extra =
      id === 'supabase'
        ? ' Enter your project URL and use a key scoped to the intended data.'
        : id === 'google-maps'
          ? ' Check that the Maps APIs required for your action are enabled.'
          : '';
    const summary = (messaging ? messagingSummaries : apps)[id] || item.description;
    const terms = actions.map((a) => a.action.replaceAll('_', ' ') + ' ' + a.description).join(' ');
    all.push({
      kind,
      text: fullName + ' ' + summary + ' ' + terms,
      html: card([path, fullName, summary], group + ' · ' + actions.length + ' actions'),
    });
    page(
      path,
      title,
      summary,
      `<a class="back" href="/integrations/${kind}/">← All ${messaging ? 'messaging' : 'app'} connectors</a>
    <h2>Connect ${e(name)}</h2>
    <ol><li>Open <strong>Settings → ${messaging ? 'Messaging' : 'App'} Connector Extensions</strong>. Select ${e(name)} and give the account a clear name.</li>
    <li>${e(setup + extra)} ${item.docsUrl ? '<a rel="noreferrer" href="' + e(item.docsUrl) + '">Provider documentation ↗</a>' : ''}</li>
    <li>${messaging ? 'Choose the receiving agent. Restrict senders and conversations in <strong>Access</strong>, then review <strong>Agent access</strong> and Contacts.' : 'Choose an owner in <strong>Agent access</strong> and start with read-only permissions.'} Enable the account, save it and run the connection test.</li></ol>
    <p><a href="/guides/connect-${kind}/">Setup, permissions and troubleshooting →</a></p>
    <h2>${messaging ? 'Test the connection in chat' : 'Try a request in chat'}</h2>
    <p>${messaging ? 'Start with the first request. The list may be empty until the account receives a message. For the second request, save a contact in Contacts and substitute its name for “Project team”.' : 'Paste this example into Chat Mode. Replace any sample names or bracketed IDs with your own details.'}</p><blockquote>${e(prompt)}</blockquote>${second}
    <h2>What your agent can do in ${e(name)}</h2><p>The short names below identify actions in OpenDeskMate. You can ask for them in plain language. Check <strong>Actions</strong> in Settings for your account’s current permissions and required inputs. ${actions.some((a) => a.conditional) ? '“Requires bridge setup” means the service that passes messages between OpenDeskMate and your account needs extra settings.' : ''}</p>
    <table><thead><tr><th>Action</th><th>What the agent can do</th></tr></thead><tbody>
    ${actions.map((a) => '<tr><td><code>' + e(a.action) + '</code>' + (a.conditional ? '<br>Requires bridge setup' : '') + '</td><td>' + e(a.description) + '</td></tr>').join('')}</tbody></table>`,
      group
    );
  }
  for (const [kind, title, desc] of [
    [
      'apps',
      'App connectors',
      'Find actions for your files, accounts and project tools. Search by app name or task.',
    ],
    [
      'messaging',
      'Messaging connectors',
      'Connect an agent to a conversation. Search by service or action and check what each account supports.',
    ],
    [
      '',
      'Apps and messaging services',
      'Find a service by name or action. Select it to see setup instructions, example requests and the actions available to an agent.',
    ],
  ]) {
    const list = all.filter((a) => !kind || a.kind === kind);
    page(
      kind ? 'integrations/' + kind : 'integrations',
      title,
      desc,
      `<div class="switcher">${[
        ['', 'All connectors'],
        ['apps', 'Apps'],
        ['messaging', 'Messaging'],
        ['models', 'AI models'],
      ]
        .map(
          ([key, label]) =>
            '<a ' +
            (kind === key ? 'aria-current="page"' : '') +
            ' href="/integrations/' +
            (key ? key + '/' : '') +
            '">' +
            label +
            '</a>'
        )
        .join('')}</div>
  ${filter('Search ' + list.length + ' connectors', list)}`,
      'Integrations',
      true
    );
  }
}
