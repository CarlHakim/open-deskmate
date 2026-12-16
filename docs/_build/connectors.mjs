import { catalog } from './catalog.mjs';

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
    'Register the OAuth client with the provider. Copy the exact callback address from Setup, enter the client details and request only the scopes needed. Select Connect OAuth and sign in.',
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
      ? guide.instructions + ' Use the ' + guide.token + ' field in Setup.'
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
    const summary = item.description;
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
      `<a class="back" href="/integrations/${kind}/">← All ${group.toLowerCase()} connectors</a>
    <h2>Connect ${e(name)}</h2>
    <ol><li>Open <strong>Settings → ${messaging ? 'Messaging' : 'App'} Connector Extensions</strong>. Select ${e(name)} and give the account a clear name.</li>
    <li>${e(setup + extra)} ${item.docsUrl ? '<a rel="noreferrer" href="' + e(item.docsUrl) + '">Provider documentation ↗</a>' : ''}</li>
    <li>${messaging ? 'Choose the receiving agent. Restrict senders and conversations in <strong>Access</strong>, then review <strong>Agent access</strong> and Contacts.' : 'Choose an owner in <strong>Agent access</strong> and start with read-only permissions.'} Enable the account, save it and run the connection test.</li></ol>
    <p><a href="/guides/connect-${kind}/">Setup, permissions and troubleshooting →</a></p>
    <h2>Try a prompt</h2><blockquote>${e(prompt)}</blockquote>${second}
    <h2>Available actions</h2><p>Check <strong>Actions</strong> in Settings for your account’s current permissions and required inputs. ${actions.some((a) => a.conditional) ? 'Actions marked “Configured bridge” need the matching provider settings.' : ''}</p>
    <table><thead><tr><th>Action</th><th>What the agent can do</th></tr></thead><tbody>
    ${actions.map((a) => '<tr><td><code>' + e(a.action) + '</code>' + (a.conditional ? '<br>Configured bridge' : '') + '</td><td>' + e(a.description) + '</td></tr>').join('')}</tbody></table>`,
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
      'Integration directory',
      'Search apps and messaging services by name or action. For model connections, see the AI models guide.',
    ],
  ]) {
    const list = all.filter((a) => !kind || a.kind === kind);
    page(
      kind ? 'integrations/' + kind : 'integrations',
      title,
      desc,
      `<div class="switcher">${[
        ['', 'All'],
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
