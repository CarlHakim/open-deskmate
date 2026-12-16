import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { BookOpen, Bug, Calendar, Check, ChevronDown, CodeXml, Copy, CopyPlus, Ellipsis,
  FileText, Folder, FolderCog, Maximize2, Plug, Plus, Search, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { BUILD_RECIPES } from '@/lib/build-recipes';
import { DEFAULT_PROMPT_CATEGORIES, DEFAULT_PROMPT_CATEGORY, mergePromptCategories, normalizePromptCategoryName } from '@/lib/prompt-categories';
import { useSavedPromptsStore, type SavedPrompt } from '@/stores/savedPromptsStore';

const styles = [
  { category: 'Build', glyph: '</>', Icon: CodeXml, color: '#2563eb', name: 'Blue' },
  { category: 'Research', glyph: '🔍', Icon: Search, color: '#8055da', name: 'Purple' },
  { category: 'Automation', glyph: '📅', Icon: Calendar, color: '#0d9488', name: 'Teal' },
  { category: 'Files', glyph: '📁', Icon: Folder, color: '#d97706', name: 'Amber' },
  { category: 'Troubleshooting', glyph: '🐞', Icon: Bug, color: '#e15252', name: 'Coral' },
  { category: 'Connectors', glyph: '🔌', Icon: Plug, color: '#db4789', name: 'Pink' },
];

const field = 'h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm text-foreground focus:ring-2 focus:ring-ring';
const primary = 'bg-emerald-300 font-semibold text-slate-950 hover:bg-emerald-200';
const iconButton = 'rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40';
const card = 'min-w-0 rounded-xl border border-border bg-background/30';
type Draft = Pick<SavedPrompt, 'title' | 'category' | 'description' | 'content' | 'color' | 'icon'>;

function appearance(item: Pick<Draft, 'category' | 'icon' | 'color'>) {
  const preset = styles.find(style => style.category === item.category);
  return { icon: item.icon || preset?.glyph || '', color: item.color || preset?.color || '#64748b' };
}

function PromptIcon({ item }: { item: Pick<Draft, 'category' | 'icon' | 'color'> }) {
  const { icon, color } = appearance(item);
  const Icon = styles.find(style => style.glyph === icon)?.Icon;
  return (
    <span style={{ backgroundColor: color }} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-white">
      {Icon ? <Icon className="h-5 w-5" /> : icon ? <span className="truncate px-1">{icon}</span> : <FileText className="h-5 w-5" />}
    </span>
  );
}

function Tip({ text, children }: { text: string; children: ReactElement }) {
  return <Tooltip><TooltipTrigger asChild>{children}</TooltipTrigger><TooltipContent className="text-xs">{text}</TooltipContent></Tooltip>;
}

function AppearancePicker({ draft, patch }: { draft: Draft; patch: (changes: Partial<Draft>) => void }) {
  const [open, setOpen] = useState(false);
  const { color, icon } = appearance(draft);
  return (
    <div className="flex flex-wrap items-end gap-5">
      <div>
        <p className="mb-1.5 text-xs">Icon</p>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button type="button" aria-label="Choose icon" className="flex items-center gap-2 rounded-lg border border-input bg-background p-1 pr-2">
              <PromptIcon item={draft} /><ChevronDown className="h-4 w-4" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="space-y-3">
            <div className="flex justify-between">
              {styles.map(({ Icon, glyph, category }) => (
                <button key={category} type="button" aria-label={category + ' icon'} aria-pressed={icon === glyph}
                  className="rounded-md p-2 hover:bg-muted aria-pressed:bg-primary/20"
                  onClick={() => { patch({ icon: glyph }); setOpen(false); }}><Icon className="h-5 w-5" /></button>
              ))}
            </div>
            <input aria-label="Icon text" placeholder="Custom icon text" maxLength={12} className={field}
              value={draft.icon ?? ''} onChange={event => patch({ icon: event.target.value })} />
            <Button size="sm" variant="outline" onClick={() => { patch({ icon: undefined }); setOpen(false); }}>Use category icon</Button>
          </PopoverContent>
        </Popover>
      </div>
      <div className="min-w-0">
        <p className="mb-1.5 text-xs">Colour</p>
        <div className="flex min-h-11 flex-wrap items-center gap-2">
          {styles.map(style => (
            <button key={style.color} type="button" aria-label={style.name} aria-pressed={color === style.color}
              className="flex h-7 w-7 items-center justify-center rounded-full text-white hover:ring-2 hover:ring-ring"
              style={{ backgroundColor: style.color }} onClick={() => patch({ color: style.color })}>
              {color === style.color && <Check className="h-4 w-4" />}
            </button>
          ))}
          <Tip text="Choose a custom colour">
            <input type="color" aria-label="Prompt card color" value={color} className="h-8 w-7 cursor-pointer bg-transparent"
              onChange={event => patch({ color: event.target.value })} />
          </Tip>
        </div>
      </div>
    </div>
  );
}

function CategoryManager({ categories, prompts, onMove }: {
  categories: string[];
  prompts: SavedPrompt[];
  onMove: (from: string, to: string) => void;
}) {
  const { createCategory, renameCategory, deleteCategory } = useSavedPromptsStore();
  const [selected, setSelected] = useState<string>(DEFAULT_PROMPT_CATEGORY);
  const [name, setName] = useState('');
  const [rename, setRename] = useState(selected);
  const [replacement, setReplacement] = useState<string>(DEFAULT_PROMPT_CATEGORY);
  const builtIn = DEFAULT_PROMPT_CATEGORIES.some(category => category === selected);
  const exists = (value: string) => categories.some(category => category.toLowerCase() === value.toLowerCase());
  const next = normalizePromptCategoryName(name);
  const renamed = normalizePromptCategoryName(rename);

  function choose(category: string) {
    setSelected(category);
    setRename(category);
    setReplacement(DEFAULT_PROMPT_CATEGORY);
  }

  return (
    <div className="grid gap-4 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      <div className="max-h-80 space-y-1 overflow-y-auto">
        {categories.map(category => (
          <button type="button" key={category} aria-pressed={category === selected} onClick={() => choose(category)}
            className="flex w-full justify-between gap-2 rounded-md p-2 text-left hover:bg-muted aria-pressed:bg-sky-500/15">
            <span className="truncate">{category}</span>
            <span className="text-muted-foreground">{prompts.filter(prompt => prompt.category === category).length}</span>
          </button>
        ))}
      </div>
      <div className="min-w-0 space-y-4">
        <form className="space-y-2" onSubmit={event => {
          event.preventDefault();
          if (!next || exists(next)) return;
          createCategory(next);
          choose(next);
          setName('');
        }}>
          <label htmlFor="prompt-category-name">Add category</label>
          <div className="flex gap-2">
            <input id="prompt-category-name" placeholder="Client work" maxLength={80} className={field} value={name} onChange={event => setName(event.target.value)} />
            <Button type="submit" disabled={!next || exists(next)}>Add</Button>
          </div>
          {next && exists(next) && <p className="text-xs text-muted-foreground">This category already exists.</p>}
        </form>
        {builtIn ? <p className="text-xs text-muted-foreground">Built-in categories are shared with recipes. Select a custom category to rename or delete it.</p> : (
          <>
            <div className="space-y-2">
              <label htmlFor="rename-prompt-category">Rename category</label>
              <div className="flex gap-2">
                <input id="rename-prompt-category" className={field} maxLength={80} value={rename} onChange={event => setRename(event.target.value)} />
                <Button variant="outline" disabled={!renamed || renamed === selected || (exists(renamed) && selected.toLowerCase() !== renamed.toLowerCase())} onClick={() => {
                  renameCategory(selected, renamed);
                  onMove(selected, renamed);
                  choose(renamed);
                }}>Rename</Button>
              </div>
            </div>
            <label className="grid gap-2">Move prompts before deleting
              <select className={field} value={replacement} onChange={event => setReplacement(event.target.value)}>
                {categories.filter(category => category !== selected).map(category => <option key={category}>{category}</option>)}
              </select>
            </label>
            <Button variant="outline" className="text-destructive" onClick={() => {
              if (!window.confirm('Delete “' + selected + '” and move its prompts to “' + replacement + '”?')) return;
              deleteCategory(selected, replacement);
              onMove(selected, replacement);
              choose(replacement);
            }}>Delete selected category</Button>
          </>
        )}
      </div>
    </div>
  );
}

function firstPromptTitle(content: string): string {
  const firstLine = content.split(/\r?\n/).find((line) => line.trim())?.trim() || 'Saved prompt';
  return firstLine.length > 72 ? `${firstLine.slice(0, 69)}...` : firstLine;
}

export default function PromptLibrarySettingsPanel() {
  const { prompts, categories, loadPrompts, savePrompt, updatePrompt, deletePrompt } = useSavedPromptsStore();
  const [recipes, setRecipes] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [recipeId, setRecipeId] = useState('');
  const [editor, setEditor] = useState<{ id?: string; draft: Draft } | null>(null);
  const [feedback, setFeedback] = useState('');

  useEffect(() => { loadPrompts(); }, [loadPrompts]);

  const allCategories = useMemo(() => mergePromptCategories(categories, prompts.map(p => p.category),
    BUILD_RECIPES.map(recipe => recipe.category)), [categories, prompts]);
  const matches = (item: Draft) => (!filter || item.category === filter) &&
    [item.title, item.description, item.category, item.content].join(' ').toLowerCase().includes(query.trim().toLowerCase());
  const saved = prompts.filter(matches);
  const bundled = BUILD_RECIPES.filter(recipe => matches({ ...recipe, content: recipe.prompt }));
  const recipe = bundled.find(item => item.id === recipeId) ?? bundled[0];
  const selected = editor ? prompts.find(item => item.id === editor.id) : saved.find(item => item.id === selectedId) ?? saved[0];
  const blank: Draft = { title: '', category: filter || DEFAULT_PROMPT_CATEGORY, content: '' };
  const draft: Draft = editor?.draft ?? selected ?? blank;
  const dirty = Boolean(editor && (['title', 'content', 'description', 'category', 'icon', 'color'] as const)
    .some(key => (draft[key] || '') !== ((selected ?? blank)[key] || '')));
  const items = recipes ? bundled : saved;
  const noun = recipes ? 'recipe' : 'prompt';
  const content = recipes ? recipe?.prompt ?? '' : draft.content;

  function patch(changes: Partial<Draft>) {
    setFeedback('');
    setEditor({ id: selected?.id, draft: { ...draft, ...changes } });
  }

  function canLeave() {
    return !dirty || window.confirm('Discard unsaved prompt changes?');
  }

  function resetView(id: string) {
    setSelectedId(id);
    setEditor(null);
    setQuery('');
    setFilter('');
    setRecipes(false);
    setFeedback('');
  }

  function save() {
    if (!draft.content.trim()) return;
    const title = draft.title.trim() || firstPromptTitle(draft.content);
    const metadata = { description: draft.description, icon: draft.icon, color: draft.color };
    if (selected) {
      updatePrompt(selected.id, title, draft.content, draft.category, metadata);
      resetView(selected.id);
    } else {
      resetView(savePrompt(title, draft.content, draft.category, metadata).id);
    }
    setFeedback('Prompt saved');
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(content);
      setFeedback('Copied');
    } catch {
      setFeedback('Copy failed. Select the text to copy it manually.');
    }
  }

  const textArea = (
    <textarea aria-label="Prompt content" placeholder="Prompt content" value={content}
      readOnly={recipes} onChange={event => patch({ content: event.target.value })}
      className={cn(field, 'resize-y py-3 leading-relaxed', expanded ? 'h-[65vh]' : 'h-[clamp(9rem,100vh-47rem,23rem)]')} />
  );

  return (
    <TooltipProvider delayDuration={250}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border pb-2">
          <div className="flex flex-wrap gap-4" role="group" aria-label="Prompt library">
            {[false, true].map(isRecipe => {
              const Icon = isRecipe ? BookOpen : FileText;
              return (
                <button key={String(isRecipe)} type="button" aria-pressed={recipes === isRecipe}
                  className="-mb-2 flex items-center gap-2 border-b-2 border-transparent px-1 pb-3 pt-1 text-sm font-medium text-muted-foreground hover:text-foreground aria-pressed:border-sky-500 aria-pressed:text-sky-700 dark:aria-pressed:text-sky-300"
                  onClick={() => { setRecipes(isRecipe); setFeedback(''); }}>
                  <Icon className="h-4 w-4" />{isRecipe ? 'Bundled recipes' : 'Saved prompts'}
                  {!isRecipe && <span aria-hidden="true" className="rounded-full bg-sky-500/15 px-2 text-xs">{prompts.length}</span>}
                </button>
              );
            })}
          </div>
          <Button size="sm" variant="outline" className="ml-auto" onClick={() => setCategoryOpen(true)}>
            <FolderCog className="mr-2 h-4 w-4" /> Manage categories
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[12rem] flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input type="search" aria-label="Search prompts and recipes" placeholder={recipes ? 'Search recipes…' : 'Search prompts…'}
              className={cn(field, 'pl-9')} value={query} onChange={event => { setQuery(event.target.value); setFeedback(''); }} />
          </div>
          <select aria-label="Filter by category" className={cn(field, 'w-40 min-[1250px]:w-52')} value={filter}
            onChange={event => { setFilter(event.target.value); setFeedback(''); }}>
            <option value="">All categories</option>
            {allCategories.map(category => <option key={category}>{category}</option>)}
          </select>
          <Button className={primary} onClick={() => {
            if (!canLeave()) return;
            setRecipes(false);
            setFeedback('');
            setEditor({ draft: blank });
          }}><Plus className="mr-1.5 h-4 w-4" /> New prompt</Button>
        </div>

        <div className="grid items-stretch gap-4 min-[1100px]:grid-cols-[minmax(14rem,35%)_minmax(0,1fr)]">
          <aside aria-label={recipes ? 'Recipe list' : 'Prompt list'} className={cn(card, 'flex max-h-60 flex-col p-2 min-[1100px]:max-h-none')}>
            <div className="min-h-0 overflow-y-auto min-[1100px]:h-0 min-[1100px]:min-h-80 min-[1100px]:flex-1">
              {items.length === 0 && (
                <div className="space-y-2 p-4 text-sm text-muted-foreground">
                  <p>{query || filter ? 'No matching ' + noun + 's.' : 'Create your first prompt or choose a bundled recipe.'}</p>
                  {(query || filter) && <button className="text-primary" onClick={() => { setQuery(''); setFilter(''); }}>Clear filters</button>}
                </div>
              )}
              {items.map(item => (
                <button type="button" key={item.id} aria-pressed={item.id === (recipes ? recipe?.id : selected?.id)}
                  className="flex w-full items-center gap-3 rounded-lg border border-transparent px-3 py-3 text-left hover:bg-muted aria-pressed:border-sky-500/70 aria-pressed:bg-sky-500/15"
                  onClick={() => {
                    if (recipes) setRecipeId(item.id);
                    else if (item.id !== selected?.id && canLeave()) {
                      setEditor(null);
                      setSelectedId(item.id);
                    }
                    setFeedback('');
                  }}>
                  <PromptIcon item={item} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{item.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{item.category}</span>
                  </span>
                </button>
              ))}
            </div>
            <p className="px-3 pb-1 pt-3 text-xs text-muted-foreground">{items.length} {noun}{items.length !== 1 && 's'}</p>
          </aside>

          <section className={cn(card, 'flex flex-col gap-2.5 p-4')}>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="mr-auto text-base font-semibold">{recipes ? 'Recipe preview' : selected ? 'Edit prompt' : 'New prompt'}</h3>
              {!recipes && dirty && <span className="text-xs text-amber-600 dark:text-amber-300">Unsaved changes</span>}
              <Tip text="Copy prompt content">
                <button className={iconButton} aria-label="Copy prompt content" disabled={!content} onClick={copy}><Copy className="h-4 w-4" /></button>
              </Tip>
              {!recipes && (
                <DropdownMenu>
                  <Tip text="More prompt actions">
                    <DropdownMenuTrigger className={iconButton} aria-label="More prompt actions"><Ellipsis className="h-5 w-5" /></DropdownMenuTrigger>
                  </Tip>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem disabled={!selected} onSelect={() => {
                      if (!selected) return;
                      setEditor({ draft: { ...draft, title: ('Copy of ' + draft.title).slice(0, 120) } });
                      setFeedback('');
                    }}><CopyPlus className="mr-2 h-4 w-4" />Duplicate prompt</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setExpanded(true)}><Maximize2 className="mr-2 h-4 w-4" />Expand editor</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
            {recipes ? recipe && (
              <div className="space-y-2">
                <h4 className="font-semibold">{recipe.title}</h4>
                <p className="text-sm text-muted-foreground">{recipe.description}</p>
              </div>
            ) : (
              <>
                <div className="grid gap-3 min-[850px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
                  <label className="grid gap-1.5 text-xs">Title
                    <input className={field} value={draft.title} placeholder="Prompt title" maxLength={120} onChange={event => patch({ title: event.target.value })} />
                  </label>
                  <label className="grid gap-1.5 text-xs">Category
                    <select className={field} value={draft.category} onChange={event => patch({ category: event.target.value })}>
                      {allCategories.map(category => <option key={category}>{category}</option>)}
                    </select>
                  </label>
                </div>
                <label className="grid gap-1.5 text-xs">Description
                  <input className={field} value={draft.description ?? ''} placeholder="Short description" maxLength={240} onChange={event => patch({ description: event.target.value })} />
                </label>
              </>
            )}
            {recipes && !recipe ? <p className="text-sm text-muted-foreground">Select a recipe to preview it.</p> : (
              <div>
                <div className="mb-1 flex items-center justify-between text-xs">Prompt content
                  <Tip text="Expand prompt content"><button aria-label="Expand prompt content" className={iconButton} onClick={() => setExpanded(true)}><Maximize2 className="h-4 w-4" /></button></Tip>
                </div>
                {!expanded && textArea}
              </div>
            )}
            {!recipes && <AppearancePicker draft={draft} patch={patch} />}
            <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border pt-3">
              {!recipes && selected && (
                <Button variant="ghost" className="text-destructive" onClick={() => {
                  if (!window.confirm('Delete “' + selected.title + '” and any unsaved changes?')) return;
                  deletePrompt(selected.id);
                  resetView('');
                }}><Trash2 className="mr-1.5 h-4 w-4" /> Delete</Button>
              )}
              <span role="status" className="mr-auto text-xs text-muted-foreground">{feedback}</span>
              {recipes ? (
                <Button className={primary} disabled={!recipe} onClick={() => {
                  if (!recipe || !canLeave()) return;
                  resetView(savePrompt('Recipe: ' + recipe.title, recipe.prompt, recipe.category, { description: recipe.description }).id);
                  setFeedback('Prompt saved');
                }}>Save as prompt</Button>
              ) : (
                <>
                  <Button variant="outline" onClick={() => { setEditor(null); setFeedback(''); }}>Cancel</Button>
                  <Button className={primary} disabled={!content.trim()} onClick={save}><Check className="mr-1.5 h-4 w-4" />Save prompt</Button>
                </>
              )}
            </div>
          </section>
        </div>
      </div>
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="w-[90vw] max-w-5xl">
          <DialogHeader><DialogTitle>{recipes ? recipe?.title : draft.title || 'Prompt content'}</DialogTitle></DialogHeader>
          {expanded && textArea}
          <Button className="justify-self-end" onClick={() => setExpanded(false)}>Done</Button>
        </DialogContent>
      </Dialog>
      <Dialog open={categoryOpen} onOpenChange={setCategoryOpen}>
        <DialogContent className="w-[90vw] max-w-2xl">
          <DialogHeader><DialogTitle>Manage categories</DialogTitle></DialogHeader>
          <CategoryManager categories={allCategories} prompts={prompts} onMove={(from, to) => {
            if (filter === from) setFilter(to);
            if (editor?.draft.category === from) patch({ category: to });
          }} />
          <Button className="justify-self-end" onClick={() => setCategoryOpen(false)}>Done</Button>
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}
