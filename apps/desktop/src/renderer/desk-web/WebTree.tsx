import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Ellipsis,
  PenLine,
  Scissors,
  Trash2,
  X,
} from 'lucide-react';
import { base, FileIcon } from './WebEditor';

export type Entry = { name: string; folder?: boolean; line?: string };
export type TreeProps = {
  edit: boolean;
  upload: boolean;
  search: boolean;
  active: string;
  directory: string;
  tree: Map<string, Entry[]>;
  expanded: Set<string>;
  modified: Map<string, string>;
  dirty: Set<string>;
  rename?: string;
  onRename: (name: string) => void;
  cancel: () => void;
  choose: (entry: Entry) => void;
  command: (entry: Entry, action: 'copy' | 'cut' | 'rename' | 'delete' | 'download') => void;
  startDrag: (item: Entry | undefined) => void;
  drop: (event: DragEvent, folder: string) => void;
};

export function NameForm({
  initial = '',
  action,
  cancel,
  submit,
}: {
  initial?: string;
  action: string;
  cancel: () => void;
  submit: (value: string) => void;
}) {
  const [name, set] = useState(initial);
  return (
    <form
      className="od-new-file"
      onSubmit={(e) => {
        e.preventDefault();
        submit(name);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          cancel();
        }
      }}
    >
      <input
        required
        autoFocus
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-label="Name"
        placeholder="Name"
        value={name}
        onChange={(event) => set(event.target.value)}
        onFocus={(event) => event.target.select()}
      />
      <button aria-label={action} title={action}>
        <Check />
      </button>
      <button type="button" aria-label="Cancel" title="Cancel" onClick={cancel}>
        <X />
      </button>
    </form>
  );
}

function Row({ item, options, depth }: { item: Entry; options: TreeProps; depth: number }) {
  const { name, folder } = item;
  const { expanded, modified, edit, upload, search, command, drop } = options;
  const [over, setOver] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  const hold = useRef<number | undefined>(undefined);
  const held = useRef(false);
  const entry = useRef<HTMLDivElement>(null);
  const clear = () => {
    clearTimeout(hold.current);
  };
  useEffect(() => clear, []);
  function reveal() {
    if (!menu.current) return;
    menu.current.open = true;
    held.current = true;
    menu.current.querySelector('summary')?.focus();
  }
  const action = (operation: Parameters<TreeProps['command']>[1], label: string, icon: ReactNode) => (
    <button
      onClick={() => {
        if (menu.current) menu.current.open = false;
        command(item, operation);
      }}
    >
      {icon}
      {label}
    </button>
  );
  const mark = modified.get(name);
  if (options.rename === name)
    return (
      <NameForm key={name} action="Rename" initial={base(name)} submit={options.onRename} cancel={options.cancel} />
    );
  return (
    <div
      ref={entry}
      className={
        'od-file-row' +
        (over ? ' dropping' : '') +
        (options.active === name ? ' current' : '') +
        (options.directory === name ? ' directory' : '')
      }
      style={{ '--tree-indent': Math.min(depth, 7) * 13 + 'px' } as React.CSSProperties}
      onContextMenu={(event) => {
        event.preventDefault();
        reveal();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && menu.current?.open) {
          event.stopPropagation();
          menu.current.open = false;
          entry.current?.querySelector('button')?.focus();
        }
        if (event.key === 'F2' && edit) {
          event.preventDefault();
          command(item, 'rename');
        }
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault();
          reveal();
        }
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && menu.current)
          menu.current.open = false;
      }}
      onDragOver={(event) => {
        if (!folder || !edit || (!upload && event.dataTransfer.types.includes('Files'))) return;
        event.stopPropagation();
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        if (folder) {
          setOver(false);
          drop(event, name);
        }
      }}
    >
      <button
        className="od-file-label"
        title={name}
        aria-expanded={folder ? expanded.has(name) : undefined}
        aria-pressed={folder ? undefined : options.active === name}
        draggable={edit}
        onDragStart={(event) => {
          clear();
          event.dataTransfer.setData('application/x-opendeskmate-entry', 'move');
          event.dataTransfer.effectAllowed = 'move';
          options.startDrag(item);
        }}
        onDragEnd={() => options.startDrag(undefined)}
        onPointerDown={(event) => {
          held.current = false;
          clear();
          if (event.pointerType === 'touch') hold.current = window.setTimeout(reveal, 500);
        }}
        onPointerUp={clear}
        onPointerCancel={clear}
        onPointerMove={(event) => {
          if (Math.abs(event.movementX) + Math.abs(event.movementY) > 5) clear();
        }}
        onClick={(event) => {
          if (held.current && event.detail) {
            held.current = false;
            return;
          }
          if (menu.current) menu.current.open = false;
          options.choose(item);
        }}
      >
        {folder ? expanded.has(name) ? <ChevronDown /> : <ChevronRight /> : <i />}
        <FileIcon name={name} folder={folder} expanded={expanded.has(name)} />
        <span className="od-file-name">
          {search ? name : base(name)}
          {item.line && <small>{item.line}</small>}
        </span>
      </button>
      {options.dirty.has(name) && <i aria-label="Unsaved edits">●</i>}
      {mark && (
        <b aria-label={mark} title={mark}>
          {mark[0].toUpperCase()}
        </b>
      )}
      <details
        ref={menu}
        className="od-file-menu"
        onToggle={(event) => {
          if (!event.currentTarget.open) return;
          entry.current
            ?.closest('.od-file-tree')
            ?.querySelectorAll<HTMLDetailsElement>('details[open]')
            .forEach((other) => {
              if (other !== menu.current) other.open = false;
            });
          entry.current?.scrollIntoView?.({ block: 'nearest' });
        }}
      >
        <summary aria-label={'Actions for ' + name} title={'Actions for ' + name}>
          <Ellipsis />
        </summary>
        <div>
          {edit && action('copy', 'Copy', <Copy />)}
          {edit && action('cut', 'Cut', <Scissors />)}
          {edit && action('rename', 'Rename', <PenLine />)}
          {action('download', folder ? 'Folder ZIP' : 'Download', <Download />)}
          {edit && action('delete', 'Delete', <Trash2 />)}
        </div>
      </details>
    </div>
  );
}

export function WebTree({ options, results }: { options: TreeProps; results?: Entry[] }) {
  const entries: ReactNode[] = [];
  function append(items: Entry[], level: number) {
    for (const item of items) {
      entries.push(<Row key={item.name} item={item} depth={level} options={options} />);
      if (!results && item.folder && options.expanded.has(item.name)) {
        const children = options.tree.get(item.name);
        if (children?.length) append(children, level + 1);
        else if (children)
          entries.push(
            <small
              key={item.name + '/'}
              className="od-empty-dir"
              style={{ paddingLeft: Math.min(level + 1, 7) * 13 + 20 }}
            >
              Empty folder
            </small>
          );
      }
    }
  }
  append(results ?? options.tree.get('') ?? [], 0);
  return (
    <div className="od-file-tree" aria-label="Project files">
      {entries}
      {!entries.length && <small>{results ? 'No matching files.' : 'No visible files.'}</small>}
    </div>
  );
}
