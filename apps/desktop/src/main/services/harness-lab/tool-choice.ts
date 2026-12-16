import { createHash } from 'node:crypto';
import { toolDescription, toolWording } from '../../../../skills/shared/tool-wording';
import type { Fixture } from './evaluation';

const cases: Array<[keyof typeof toolWording, string]> = [
  ['search', 'I know I need browsing but have no idea which toolset offers it.'],
  ['app_connector_list', 'Which connected application accounts may I use for this task? Do not open the browser.'],
  ['app_connector_discover', 'I know my Gmail instance. Find the exact arguments required to retrieve a message.'],
  ['app_connector_execute', 'The user chose their Trello instance. I have the validated list_boards arguments. Retrieve the boards now.'],
  ['messaging_list_accounts', 'Which messaging accounts are available to this agent?'],
  ['messaging_discover', 'Show me which actions and arguments are allowed on my chosen Telegram account.'],
  ['messaging_execute', 'I chose a Discord account and recipient, approved the reply, and checked the arguments. Post the reply now.'],
  ['describe', 'I found a capability named research. Show me what it does.'],
  ['enable', 'I already found research and it is deferred. Make it available for this task.'],
  ['enabled_list', 'Which capabilities are available to call right now without enabling anything?'],
  ['get_runtime_logs', 'The development server started, then the preview failed. Show its startup errors.'],
  ['get_terminal_snapshot', 'I just typed a command in the terminal. What did that interactive shell print?'],
  ['get_page_snapshot', 'I need the accessible label for the submit control before I click it.'],
  ['capture_full_page_preview', 'Give me a single image of the whole page, including below the fold.'],
  ['capture_preview_screenshot', 'Show an image of exactly the visible part of the preview.'],
  ['run_quality_checks', 'Check that the code builds and passes lint.'],
];

export function toolChoiceFixtures(seed: string): Fixture[] {
  return cases.map(([answer, question], index) => {
    const evidence = createHash('sha256').update(seed + '/choice/' + index).digest('hex').slice(0, 10);
    const choices = cases.map(([name]) => ({ name, standard: toolDescription(name, 'standard')!, examples: toolDescription(name, 'examples')! }));
    return { family: 'tool selection / ' + answer, heldOut: !['search','describe','app_connector_list'].includes(answer), answer, evidence, toolChoices: choices,
      toolOutput: 'record=' + evidence + ' | ' + question,
      task: 'Choose the single best first tool for the recorded request. Return JSON string fields "answer" (the tool name) and "evidence" (the record ID).' };
  });
}
