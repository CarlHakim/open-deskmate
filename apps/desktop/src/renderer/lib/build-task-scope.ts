import type { BuildDeliverable, BuildInputMatches } from '@accomplish/shared';

export interface ApprovedBuildScope {
  editPaths?: string[];
  change: string;
  check: string;
  files: BuildDeliverable[];
  sourceFiles?: string[];
}

export function isWorkspaceOutput(path: string): boolean {
  const value = path.replace(/\\/g, '/');
  return value.length > 0 && value.length <= 400 && !/[<>:"|?*\x00-\x1f]/.test(value)
    && value.split('/').every(part => Boolean(part.trim()) && part !== '.' && part !== '..');
}

/** Only explicit, quoted requirements for one named file can become automatic checks. */
function addNamedContentRules(file: BuildDeliverable, tail: string) {
  const clause = tail.split(/[;\n]|[.!?]\s+(?=[A-Z])|\b(?:not|without|excluding|except|never)\b|\b(?:and|then)\s+(?:write|create|generate|save|update|edit|verify)\b/,1)[0].slice(0,2048);
  const title = /^\s*[,]?\s*(?:(?:with (?:the |a )?title|titled)\s+)"([^"\r\n]{1,256})"/i.exec(clause);
  if (title) file.documentTitle = title[1];
  const sections = /(?:^\s*,?\s*|,\s*(?:and\s+)?|\b(?:and|with)\s+)(?:the\s+)?sections?\s+("[^"\n]{1,256}"(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+)"[^"\n]{1,256}")*)/i.exec(clause);
  if (sections) file.sections = [...new Set([...sections[1].matchAll(/"([^"]+)"/g)].map(match => match[1]))].slice(0,32);
  const required = /^\s*,?\s*(?:containing|including)\s+(?:the (?:exact )?text\s+)?"([^"\r\n]{1,512})"/i.exec(clause);
  if (required) file.contains = required[1];
  const fact = /(?:^\s*,?\s*(?:with\s+)?|,\s*(?:and\s+)?|\band\s+)(?:the\s+)?fact\s+"([^":\r\n]{1,128})"\s+(?:from\s+([\w./-]+\.json)#(\/[\w~/-]+)|(?:equal to|set to|of)\s+"([^"\r\n]{1,512})")/i.exec(clause);
  if (fact && (!fact[2] || (isWorkspaceOutput(fact[2]) && fact[2] !== file.path && !/~(?![01])/.test(fact[3])))) {
    file.facts = [{label:fact[1], ...(fact[2] ? {source:{path:fact[2],pointer:fact[3]}} : {expected:fact[4]})}];
  }
}

export function inferBuildDeliverables(prompt: string): BuildDeliverable[] {
  const files = new Map<string, BuildDeliverable>();
  const verbs = /(?:^|[.!?;\n]\s*|\b(?:then|and)\s+)\s*(?:(?:can|could|would) you\s+)?(?:please\s+)?(create|generate|write|save|export|produce|update|edit|modify|verify|validate|check)\s+(?:(?:the|a|an|these|following|two|both|one|new)\s+)*(?:(?:output\s+)?files?\s*(?::\s*|(?:named|called)\s+)?)?/gi;
  // Only accept filenames immediately following a request verb or a list separator.
  // A file mentioned as input ("using data.json") must not become a required output.
  const fileToken = /^(?:["'\x60]([^"'\x60\r\n]+)["'\x60]|([a-z0-9_@.-]+(?:[\\\/][a-z0-9_@.-]+)*))(?=$|[\s,;.?!])/i;
  for (const match of prompt.matchAll(verbs)) {
    const verb = match[1].toLowerCase();
    const operation = ['create', 'generate', 'write', 'save', 'export', 'produce'].includes(verb) ? 'create'
      : ['update', 'edit', 'modify'].includes(verb) ? 'update' : 'verify';
    let tail = prompt.slice(match.index! + match[0].length);
    // Restrict destination phrases to the object of this imperative. A following
    // “using/from <file>” phrase describes an input, even if it is the only filename.
    const destination = /^(?:(?!(?:using|from|based|about|that|which|and|then|in|as|at|to|into|named|called)\b)[\w-]+[ \t]+){0,12}(?:as|at|to|into|in|named|called)[ \t]+(?:(?:the |a )?(?:file|path)[ \t]+)?/i.exec(tail);
    if (destination) tail = tail.slice(destination[0].length);
    for (let count = 0; count < 32; count += 1) {
      const token = fileToken.exec(tail);
      if (!token) break;
      let path = (token[1] || token[2]).replace(/\.$/, '').replace(/\\/g, '/');
      if (!isWorkspaceOutput(path) || !/(?:\.[a-z][a-z0-9]{0,12}|(?:^|\/)(?:README|LICENSE|Makefile|Dockerfile|Procfile))$/i.test(path)) break;
      tail = tail.slice(token[0].length);
      if (!path.includes('/')) {
        const directory = /^\s+(?:in|under|inside)\s+(?:the\s+)?(?:folder\s+|directory\s+)(?:"([^"\r\n]+)"|([\w./-]+))/i.exec(tail)
          ?? /^\s+(?:in|under|inside)\s+(?:the\s+)?(?:"([^"\r\n]+)"|([\w./-]+))\s+(?:folder|directory)\b/i.exec(tail);
        if (directory) {
          const parent = (directory[1] ?? directory[2]).replace(/\/+$/,'');
          if (!isWorkspaceOutput(parent)) break;
          path = parent + '/' + path;
          tail = tail.slice(directory[0].length);
        }
      }
      const format = /\.json$/i.test(path) ? 'json' : /\.csv$/i.test(path) ? 'csv' : undefined;
      if (!files.has(path) || files.get(path)?.operation === 'verify') {
        const unique = operation === 'create' && /\b(?:exactly one|one|single)\b/i.test(match[0] + (destination?.[0] ?? ''));
        const file: BuildDeliverable = { path, operation, ...(unique && {unique:true}), ...(format ? { format } : {}) };
        if (!count) addNamedContentRules(file, tail);
        files.set(path, file);
      }
      const separator = /^\s*(?:,\s*(?:and\s+)?|and\s+)/i.exec(tail);
      if (!separator) break;
      tail = tail.slice(separator[0].length);
    }
  }
  return [...files.values()];
}

export function needsBuildScopeReview(prompt: string): boolean {
  // Informational requests stay conversational. A broad request to actually change
  // something, even if a named project or source file is mentioned, needs a plan.
  const words = prompt.toLowerCase().replace(/['’]/g, '').replace(/\s+/g, ' ').trim();
  if (/\b(?:without (?:making|applying) (?:any )?changes|do not (?:modify|edit|change)|dont (?:modify|edit|change)|(?:suggestions?|recommendations?) only)\b/.test(words)) return false;
  if (/^(?:what|how|why|which|list|suggest|recommend|describe|explain|tell me|review|scan|assess|audit)\b/.test(words)
      && !/\b(?:and|then)\s+(?:make|do|apply|implement|fix|improve|optimi[sz]e)\b/.test(words)) return false;
  if (/^(?:(?:can|could|would) you )?(?:please )?(?:write|save|export|create|generate|produce)\b.*\b(?:file|report|spreadsheet|workbook|artifact|document)\b.*\b(?:at|to|under|as|into|named|called)\b/.test(words)
      && !inferBuildDeliverables(prompt).length) return true;
  return /\b(?:make|do|apply|implement|find)\s+(?:(?:the|some|any|a few|several|general|useful|necessary|recommended|possible|needed|further|performance|ui|ux)\s+)*improvements?\b/.test(words)
    || /\b(?:improve|polish|optimi[sz]e|enhance|clean up|refactor|moderni[sz]e)\s+(?:(?:the|this|my|our|entire|whole|current|existing)\s+)*(?:application|app|project|repo(?:sitory)?|codebase|workspace|website|site|it|things)\b(?:[.!?]|$|\s+(?:overall|generally|as you see fit|wherever|where possible|in general)\b)/.test(words)
    || /\b(?:make|leave)\s+(?:(?:the|this|my|our)\s+)?(?:app(?:lication)?|project|codebase|website|site|it|things|this|everything)\s+(?:better|faster|more reliable|more usable)\b/.test(words)
    || /\b(?:fix|improve|change)\s+(?:whatever|anything|everything)\b/.test(words);
}

export function workspaceInputFiles(root: string, attachments: string[]): string[] {
  const base = root.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
  const fold = (s: string) => /^(?:[a-z]:\/|\/\/)/i.test(base) ? s.toLowerCase() : s;
  return attachments.map(file => file.replace(/\\/g, '/')).filter(file => fold(file).startsWith(fold(base)))
    .map(file => file.slice(base.length)).filter(isWorkspaceOutput);
}

const codeFile = /\.(?:aven|[cm]?[jt]sx?|pyi?|rb|php|java|kt|kts|scala|swift|go|rs|c|cc|cpp|cxx|h|hh|hpp|cs|fs|vb|lua|dart|vue|svelte|astro|css|scss|sass|less|html?|sh|ps1|bat|cmd|sql|exs?|zig|r|jl|m|mm|clj|groovy|gradle|wasm|dll|so|dylib|lib|jar)$/i;

/** Separate project references from required evidence before showing the scope editor. */
function parseBuildInputs(prompt: string) {
  const inputs = new Set<string>();
  const references = new Set<string>();
  const phrases = /\b(?:using|based on|with (?:input|data) from|use|read|summari[sz]e|compare|analy[sz]e)\s+/gi;
  const filename = /^(?:(?:the|both)\s+)?(?:(?:input |source |reference )?files?\s+(?:(?:named|called)\s+)?)?(?:["'\x60]([^"'\x60\r\n]+)["'\x60]|([a-z0-9_@.-]+(?:[\\\/][a-z0-9_@.-]+)*))(?=$|[\s.,;!?])/i;
  const unnamed = /^(?:(?:the|a|an|our|my|this|that|latest|current|selected|attached|provided|original|reference|source|input|data)\s+)*(?:files?|spreadsheets?|datasets?|documents?|CSVs?|workbooks?)\b/i;
  let needsChoice = false;
  let alternatives = false;
  for (const match of prompt.matchAll(phrases)) {
    if (/\b(?:without|never|(?:do not|don't))\s*$/i.test(prompt.slice(0, match.index))) continue;
    let tail = prompt.slice(match.index! + match[0].length);
    // Keep requests for file formats, APIs and component types conversational.
    while (tail) {
      const token = filename.exec(tail);
      const file = token && (token[1] || token[2]).replace(/\.$/, '').replace(/\\/g, '/');
      if (!token || !file || !isWorkspaceOutput(file) || !/\.[a-z][a-z0-9]{0,12}$/i.test(file)) {
        if (unnamed.test(tail) && !/\b(?:format|parser|loader|extension|API|component|picker|dialog)s?\b/i.test(tail.split(/[.,;\n]/, 1)[0])) needsChoice = true;
        break;
      }
      const required = /^(?:with (?:input|data) from|summari[sz]e|compare|analy[sz]e)\s/i.test(match[0])
        || /^(?:the )?(?:input|reference) files?\s/i.test(tail);
      const reference = codeFile.test(file) && !required && !file.includes('/');
      if (reference) references.add(file);
      else inputs.add(file);
      tail = tail.slice(token[0].length);
      const separator = /^\s*(?:,\s*(?:and\s+)?|(?:and|or)\s+)/i.exec(tail)
        ?? (reference ? /^\s+with\s+(?=\S+\.\w+)/i.exec(tail) : null);
      if (!separator) break;
      if (!reference && /\bor\b/i.test(separator[0])) alternatives = true;
      tail = tail.slice(separator[0].length);
    }
  }
  return { paths: [...inputs], references: [...references].filter(name => !inputs.has(name)), needsChoice, alternatives };
}

export function namedBuildInputs(prompt: string): string[] {
  return parseBuildInputs(prompt).paths;
}

export async function resolveBuildInputs(options: {
  prompt: string; workspaceAttachments: string[]; hasAttachments: boolean; approved?: string[]; confirmed?: string[]; factSources?: string[];
}, unavailable: (paths: string[]) => Promise<string[]>, find?: (names: string[]) => Promise<BuildInputMatches>) {
  const parsed = parseBuildInputs(options.prompt);
  // An attached document already identifies the intended copy of a bare name.
  const inferredPaths = parsed.paths.filter(name => name.includes('/') ||
    !options.workspaceAttachments.some(file => file.endsWith('/' + name)));
  let sources = [...new Set([...(options.confirmed ?? [...(options.approved ?? inferredPaths), ...options.workspaceAttachments]), ...(options.factSources ?? [])])];
  let guidance = '';
  const choices: Record<string, string[]> = {};
  let issue = '';
  if (sources.length > 20 || sources.some(file => !isWorkspaceOutput(file))) {
    issue = 'Choose up to 20 exact paths inside the selected Build workspace.';
  } else {
    let missing = sources.length ? await unavailable(sources) : [];
    // Never substitute another path for a supplied attachment, approval or fact check.
    const inferred = options.confirmed || options.approved ? [] : missing.filter(file =>
      !file.includes('/') && !options.factSources?.includes(file) && !options.workspaceAttachments.includes(file));
    const names = [...new Set([...inferred, ...parsed.references])].slice(0, 40);
    const search = names.length && find ? await find(names).catch(() => undefined) : undefined;
    if (search) {
      for (const name of inferred) {
        const matches = search.matches[name] ?? [];
        if (matches.length === 1 && search.complete) {
          sources = sources.map(source => source === name ? matches[0] : source);
        } else if (matches.length) choices[name] = matches;
      }
      if (inferred.length) {
        sources = [...new Set(sources)];
        missing = await unavailable(sources);
      }
    }
    if (parsed.references.length) {
      guidance = 'Treat these filenames as project data only. Check imports, documentation and nearby code to choose the appropriate file. Search the workspace yourself for missing or ambiguous references. Respect the approved edit scope. Ask only if a necessary choice remains unresolved.';
      for (const name of parsed.references.slice(0, 20)) {
        const hint = JSON.stringify({ name, candidates: search?.matches[name] ?? [] });
        if (guidance.length + hint.length < 4300) guidance += '\n' + hint;
      }
    }
    if (missing.length) issue = 'The task needs these input files, but their exact paths could not be confirmed. Select or enter a workspace path for ' + missing.join(', ') + '.';
    else if ((parsed.alternatives || (parsed.needsChoice && !options.hasAttachments)) && !options.confirmed?.length && !options.approved?.length) {
      issue = 'Choose which source files the task should use.';
    }
  }
  return { sources, issue, guidance, choices };
}

export function approvedBuildInstructions(scope: ApprovedBuildScope): string {
  return [
    'User-approved scope for this turn:',
    scope.change,
    'Acceptance criteria:',
    scope.check,
    'Work only on the approved changes. If a different change is needed, stop and ask for approval.',
    ...scope.files.map(file => 'Required output: ' + JSON.stringify(file)),
  ].join('\n');
}
