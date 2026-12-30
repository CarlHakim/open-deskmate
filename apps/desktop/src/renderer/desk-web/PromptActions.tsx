import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { BookOpen, ChevronLeft, NotebookPen, Plus, Search, Zap } from 'lucide-react';
import { STARTER_ACTIONS, actionFields, fillAction } from '@/lib/action-shelf';
import { BUILD_RECIPES, BUILD_RECIPE_CATEGORIES } from '@/lib/build-recipes';
import { filterSlashCommands, type SlashCommandDefinition } from '@/lib/slash-commands';
import { Modal } from './Controls';
import type { Prompt } from './web-state';
import './prompt-actions.css';

type Section = 'actions' | 'recipes' | 'saved';
type Item = Prompt & { description?: string; category?: string; tags?: string[] };
type Pick = { section: Section; selected?: Item; query?: string };
type Options = { build: boolean; prompts?: Prompt[] };
const names: Record<Section, string> = {
  actions: 'Quick actions',
  recipes: 'Recipes',
  saved: 'Saved prompts',
};
const icons = { actions: Zap, recipes: BookOpen, saved: NotebookPen };
const recipes: Item[] = BUILD_RECIPES.map(({ id, title, prompt, description, category, tags }) => ({
  id,
  title,
  description,
  category,
  tags,
  // Angle brackets are placeholders in the bundled recipes only. Never
  // reinterpret HTML or other angle brackets in a user's own prompt.
  text: prompt.replace(/<([a-z][a-z0-9 -]{0,59})>/gi, '{{$1}}'),
}));
function starters(build: boolean): Item[] {
  return STARTER_ACTIONS[build ? 'build' : 'chat'].map(({ id, title, content }) => ({
    id,
    title,
    text: content,
  }));
}

function Preview({
  item,
  back,
  draft,
  copy,
  disabled,
}: {
  item: Item;
  back: () => void;
  draft: (value: string) => void;
  copy?: () => void;
  disabled: boolean;
}) {
  const [values, set] = useState<Record<string, string>>({});
  const fields = useMemo(() => actionFields(item.text), [item.text]);
  // Use only known keys, including names such as "constructor", and bound
  // the size of the interactive form for long imported templates.
  const inputs = fields.length <= 24 ? fields : [];
  const text = inputs.length
    ? fillAction(
        item.text,
        Object.fromEntries(inputs.map((field) => [field, Object.hasOwn(values, field) ? values[field] : '']))
      )
    : item.text;
  const incomplete = inputs.some((field) => !Object.hasOwn(values, field) || !values[field].trim());
  return (
    <>
      <div className="od-row">
        <button className="od-quiet" onClick={back}>
          <ChevronLeft />
          Back
        </button>
        <h3>{item.title}</h3>
      </div>
      {item.description && <p>{item.description}</p>}
      {inputs.map((field) => (
        <label key={field}>
          {field}
          <input
            className="od-input"
            autoComplete="off"
            value={Object.hasOwn(values, field) ? values[field] : ''}
            onChange={(event) => set({ ...values, [field]: event.target.value })}
          />
        </label>
      ))}
      {fields.length > inputs.length && <p>Fill in the placeholders in the draft before sending.</p>}
      <div className="od-block">
        <h3>Draft preview</h3>
        <pre className="od-prompt-preview">{text}</pre>
      </div>
      <div className="od-row">
        {copy && (
          <button className="od-btn" onClick={copy}>
            Save a copy
          </button>
        )}
        <button
          className="od-btn primary"
          disabled={disabled || incomplete || !text.trim()}
          onClick={() => draft(text)}
        >
          Add to prompt
        </button>
      </div>
      <small>Review the draft before sending. This won’t start the agent.</small>
    </>
  );
}

export function PromptPicker({
  build,
  prompts,
  draft,
  edit,
  initial,
  disabled = false,
}: Options & {
  draft: (value: string) => void;
  edit?: (item: Prompt) => void;
  initial: Pick;
  disabled?: boolean;
}) {
  const [section, change] = useState(initial.section);
  const [selected, select] = useState(initial.selected);
  const [query, search] = useState(initial.query || '');
  const [category, filter] = useState('');
  const items = section === 'saved' ? prompts || [] : section === 'recipes' ? recipes : starters(build);
  const Icon = icons[section];
  const term = query.toLowerCase().trim();
  const matches = (items as Item[]).filter(
    (item) =>
      (!category || category === item.category) &&
      [item.title, item.description, item.category, item.tags?.join(' '), item.text].some((field) =>
        field?.toLowerCase().includes(term)
      )
  );
  if (selected)
    return (
      <Preview
        item={selected}
        back={() => select(undefined)}
        disabled={disabled}
        draft={draft}
        copy={
          edit && section !== 'saved'
            ? () => edit({ id: '', title: selected.title, text: selected.text })
            : undefined
        }
      />
    );
  return (
    <>
      <div className="od-row od-prompt-tabs" role="group" aria-label="Prompt collections">
        {(['actions', 'recipes', 'saved'] as const).map((key) =>
          key === 'saved' && !prompts ? null : (
            <button
              key={key}
              className="od-quiet"
              aria-pressed={section === key}
              onClick={() => {
                change(key);
                search('');
                filter('');
              }}
            >
              {names[key]}
            </button>
          )
        )}
      </div>
      <div className="od-row">
        <div className="od-find grow">
          <Search />
          <input
            type="search"
            placeholder={'Search ' + names[section].toLowerCase() + '…'}
            value={query}
            onChange={(event) => search(event.target.value)}
            aria-label={section === 'saved' ? 'Find a saved prompt' : 'Search ' + names[section].toLowerCase()}
          />
        </div>
        {section === 'saved' && edit && (
          <button className="od-btn" onClick={() => edit({ id: '', title: '', text: '' })}>
            <Plus />
            New
          </button>
        )}
        {section === 'saved' && items.some((item) => item.category) && (
          <select
            className="od-input"
            aria-label="Saved prompt category"
            value={category}
            onChange={(e) => filter(e.target.value)}
          >
            <option value="">All categories</option>
            {[...new Set(items.map((item) => item.category).filter(Boolean))].map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
        {section === 'recipes' && (
          <select
            className="od-input"
            aria-label="Recipe category"
            value={category}
            onChange={(e) => filter(e.target.value)}
          >
            <option value="">All categories</option>
            {BUILD_RECIPE_CATEGORIES.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        )}
      </div>
      <small>Type / in the prompt box for shortcuts. Pick an item to preview its draft.</small>
      <div>
        {matches.map((item) => (
          <div className="od-row od-entry" key={item.id}>
            <button className="od-plain grow" onClick={() => select(item)}>
              <Icon />
              <span>
                {item.title}
                {section === 'saved' && item.category && <small>{item.category}</small>}
                <small>{item.description || item.text.slice(0, 100)}</small>
              </span>
            </button>
            {section === 'saved' && edit && (
              <button className="od-quiet" onClick={() => edit(item)}>
                Edit
              </button>
            )}
          </div>
        ))}
        {!matches.length && (
          <small>{query || category ? 'No matching prompts.' : 'Save your first prompt or choose a recipe.'}</small>
        )}
      </div>
    </>
  );
}

type Active = Pick & { replace?: string };

// Reuse the desktop matcher with a strict local catalog. No desktop plugin,
// shell, navigation or task command is dispatched from the browser input.
function commandList(text: string, actions: Item[], prompts: Prompt[] | undefined, show: (pick: Pick) => void) {
  if (!/^\/[^/\r\n]{0,100}$/.test(text)) return [];
  const commands: SlashCommandDefinition[] = [];
  function add(section: Section, command: string, aliases: string[], selected?: Item) {
    commands.push({
      id: section + ':' + (selected?.id || command),
      command,
      aliases,
      title: selected?.title || names[section],
      description: selected ? 'Preview draft' : 'Browse',
      execute: () => show({ section, selected }),
    });
  }
  add('actions', 'actions', ['action', 'quick']);
  add('recipes', 'recipe', ['recipes']);
  if (prompts) add('saved', 'prompt', ['prompts', 'saved']);
  for (const action of actions) {
    const name = action.id.slice('starter:'.length);
    add('actions', name, name === 'summarise' ? ['summarize'] : name === 'tests' ? ['test'] : [], action);
  }
  const match = /^\/(prompts?|saved|recipes?|actions?)\s+(.+)$/i.exec(text);
  if (match) {
    const section: Section = /^recipe/i.test(match[1])
      ? 'recipes'
      : /^action/i.test(match[1])
        ? 'actions'
        : 'saved';
    const list = section === 'recipes' ? recipes : section === 'actions' ? actions : prompts;
    if (!list) return [];
    const query = match[2].trim().toLowerCase();
    commands.length = 0;
    for (const item of list) {
      if (!item.title.toLowerCase().includes(query)) continue;
      add(section, match[1].toLowerCase(), [], item);
      if (commands.length === 8) break;
    }
    return commands;
  }
  return filterSlashCommands(text, commands).slice(0, 8);
}

export function usePromptActions({
  build,
  prompts,
  text,
  disabled,
  insert,
}: Options & {
  text: string;
  disabled: boolean;
  insert: (value: string) => void;
}) {
  const id = useId();
  const [pick, choose] = useState<Active>();
  const [index, highlight] = useState(0);
  const [typing, suggest] = useState(false);
  const actions = starters(build);
  const matches =
    typing && !disabled && !pick
      ? commandList(text, actions, prompts, (next) => {
          suggest(false);
          choose({ ...next, replace: text });
        })
      : [];
  const current = index < matches.length ? index : 0;
  const active = matches.length > 0;
  const option = (i: number) => id + '-' + i;
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!active || event.nativeEvent.isComposing || event.shiftKey) return false;
    const key = event.key;
    if (!['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(key)) return false;
    event.preventDefault();
    event.stopPropagation();
    if (key === 'Escape') suggest(false);
    else if (key === 'Enter') {
      if (!event.repeat) void matches[current].execute();
    } else {
      const next = (current + (key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
      highlight(next);
      document.getElementById(option(next))?.scrollIntoView?.({ block: 'nearest' });
    }
    return true;
  }
  return {
    active,
    onKeyDown,
    changed: (next: string) => {
      highlight(0);
      suggest(next.startsWith('/'));
    },
    controls: active ? id : undefined,
    selected: active ? option(current) : undefined,
    list: active && (
      <div className="od-slash" role="listbox" aria-label="Draft commands" id={id}>
        {matches.map((command, i) => (
          <button
            key={command.id}
            type="button"
            role="option"
            id={option(i)}
            aria-selected={current === i}
            onClick={() => void command.execute()}
          >
            <span>/{command.command}</span>
            {command.title}
          </button>
        ))}
      </div>
    ),
    buttons: (
      <>
        {actions.map((item) => (
          <button
            className="od-quiet od-starter"
            key={item.id}
            disabled={disabled}
            onClick={() => choose({ section: 'actions', selected: item })}
          >
            {item.title}
          </button>
        ))}
        <button
          className="od-quiet od-all-actions"
          title="All actions · type / for shortcuts"
          aria-label="All actions"
          aria-haspopup="dialog"
          disabled={disabled}
          onClick={() => choose({ section: 'actions' })}
        >
          <Zap />
          <span>All actions</span>
        </button>
      </>
    ),
    modal: pick && (
      <Modal title="All actions" close={() => choose(undefined)}>
        <PromptPicker
          initial={pick}
          build={build}
          prompts={prompts}
          disabled={disabled}
          draft={(value) => {
            if (disabled) return;
            const prior = pick.replace === text ? '' : text;
            insert(prior ? prior + '\n\n' + value : value);
            choose(undefined);
            suggest(false);
          }}
        />
      </Modal>
    ),
  };
}
