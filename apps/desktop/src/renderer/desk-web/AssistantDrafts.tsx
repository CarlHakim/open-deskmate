import { useEffect, useState } from 'react';
import { Modal } from './Controls';
import type { Chat } from './web-state';
import { type AssistantDraft, type Checklist, nextJobsPrompt, recentJobs, workPrompt } from './assistance';

export function useAssistantDraft(
  key: string,
  allowed: boolean,
  current: string,
  insert: AssistantDraft,
  agent: string
) {
  const [proposal, change] = useState<{ key: string; text: string }>();
  useEffect(() => {
    change((previous) => (allowed && previous?.key === key ? previous : undefined));
  }, [key, allowed]);
  const review = allowed ? (text: string) => change({ key, text }) : undefined;
  const length = (current ? current.length + 2 : 0) + (proposal?.text.length || 0);
  const dialog =
    allowed && proposal && proposal.key === key ? (
      <Modal title="Review prompt" close={() => change(undefined)}>
        <p>
          This adds text to the prompt for {agent}. Review the details before sharing them with this conversation.
          The normal task and token controls apply when you send it.
        </p>
        {current && <small>The text will follow the draft already in the composer.</small>}
        <textarea
          className="od-input"
          aria-label="Suggested prompt"
          rows={12}
          value={proposal.text}
          onChange={(event) => change({ key, text: event.target.value })}
        />
        {length > 100000 && <p role="alert">Shorten the combined draft to 100,000 characters or fewer.</p>}
        <div className="od-row">
          <button className="od-btn" onClick={() => change(undefined)}>
            Cancel
          </button>
          <button
            className="od-btn primary"
            disabled={!proposal.text.trim() || length > 100000}
            onClick={() => {
              change(undefined);
              insert(proposal.text);
            }}
          >
            Add to prompt
          </button>
        </div>
      </Modal>
    ) : null;
  return { review, dialog };
}

export function Planner({
  entries,
  agent,
  build,
  review,
}: {
  entries: Chat[];
  agent: string;
  build: boolean;
  review: AssistantDraft;
}) {
  const [goal, describe] = useState('');
  const [selected, select] = useState<string[]>([]);
  const rows = recentJobs(entries, agent, build);
  const chosen = rows.filter((row) => selected.includes(row.id));
  return (
    <details className="od-block">
      <summary>Plan next jobs</summary>
      <p>
        Choose recent work for this agent or describe a goal. Only selected titles and statuses are added to this
        draft.
      </p>
      <label>
        Goal
        <textarea
          className="od-input"
          rows={2}
          maxLength={600}
          value={goal}
          onChange={(e) => describe(e.target.value)}
          placeholder="What should I finish this week?"
        />
      </label>
      {rows.map((row) => (
        <label className="od-option" key={row.id}>
          <input
            type="checkbox"
            checked={selected.includes(row.id)}
            onChange={(e) =>
              select(e.target.checked ? [...selected, row.id] : selected.filter((id) => id !== row.id))
            }
          />
          <span>
            {row.title}
            <small>{row.status}</small>
          </span>
        </label>
      ))}
      <button
        className="od-btn"
        disabled={!goal.trim() && !chosen.length}
        onClick={() => review(nextJobsPrompt(chosen, goal))}
      >
        Draft a planning request
      </button>
      <small>Send the reviewed prompt to get suggestions. Each suggestion opens as an editable draft.</small>
    </details>
  );
}

export function WorkPrompt({
  review,
  title,
  notes,
  lists,
  dirty,
}: {
  review: AssistantDraft;
  title: string;
  notes: { title?: string; text: string }[];
  lists: Checklist[];
  dirty: boolean;
}) {
  const [source, pick] = useState(0);
  const [purpose, choose] = useState('review the work');
  const [instructions, write] = useState('');
  const [includeTitle, include] = useState(false);
  const [completed, finish] = useState(false);
  const [dates, showDates] = useState(false);
  const [people, showPeople] = useState(false);
  const [context, showContext] = useState(true);
  const checklist = lists[source],
    note = notes[source - lists.length];
  if (!lists.length && !notes.length) return null;
  const count = checklist?.items.filter((row) => completed || !row.completed).length;
  return (
    <details className="od-block">
      <summary>Make a prompt from a checklist or note</summary>
      <label>
        Source
        <select className="od-input" value={source} onChange={(e) => pick(+e.target.value)}>
          {lists.map((list, i) => (
            <option key={'list' + i} value={i}>
              Checklist · {list.name}
            </option>
          ))}
          {notes.map((n, i) => (
            <option key={'note' + i} value={i + lists.length}>
              Note · {n.title || i + 1}
            </option>
          ))}
        </select>
      </label>
      <label>
        Purpose
        <select className="od-input" value={purpose} onChange={(e) => choose(e.target.value)}>
          <option value="review the work">Review</option>
          <option value="build the requested changes">Build</option>
          <option value="research the task">Research</option>
          <option value="write a document">Write</option>
          <option value="follow the goal below">Custom</option>
        </select>
      </label>
      <label className="od-option">
        <input type="checkbox" checked={includeTitle} onChange={(e) => include(e.target.checked)} />
        Include work item title
      </label>
      {checklist && (
        <>
          <label className="od-option">
            <input type="checkbox" checked={context} onChange={(e) => showContext(e.target.checked)} />
            Include checklist context
          </label>
          <label className="od-option">
            <input type="checkbox" checked={completed} onChange={(e) => finish(e.target.checked)} />
            Include completed items
          </label>
          <label className="od-option">
            <input type="checkbox" checked={dates} onChange={(e) => showDates(e.target.checked)} />
            Include due dates
          </label>
          <label className="od-option">
            <input type="checkbox" checked={people} onChange={(e) => showPeople(e.target.checked)} />
            Include assignee names
          </label>
          <small>{count} items selected</small>
        </>
      )}
      <label>
        Extra instructions
        <textarea
          className="od-input"
          maxLength={1000}
          rows={2}
          value={instructions}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      {dirty && <small>Save your changes to the item before drafting a prompt.</small>}
      <button
        className="od-btn"
        disabled={
          dirty ||
          (purpose === 'follow the goal below' && !instructions.trim()) ||
          (checklist ? !count : !note?.text.trim())
        }
        onClick={() =>
          review(
            workPrompt({
              title: includeTitle ? title : undefined,
              purpose,
              instructions,
              checklist,
              note,
              completed,
              dates,
              people,
              context,
            })
          )
        }
      >
        Draft a request for the agent
      </button>
    </details>
  );
}
