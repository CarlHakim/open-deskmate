import type { BuildQualityCheckKind } from './build-mode';

/** User-approved output, relative to the selected Build project. */
export interface BuildDeliverable {
  path: string;
  operation: 'create' | 'update' | 'verify';
  format?: 'text' | 'json' | 'csv';
  contains?: string;
  /** One labeled line per expected fact, e.g. "Version: 1.2.3" in a release report. */
  facts?: { label: string; expected?: string; source?: { path: string; pointer: string } }[];
  /** Require exactly one newly delivered file with this basename throughout the bounded workspace search. */
  unique?: boolean;
  documentTitle?: string;
  sections?: string[];
  jsonFields?: Record<string, string | number | boolean | null>;
  role?: { field: string; value: string };
  csvHeaders?: string[];
  /** Count matching regular files in this output's directory. */
  siblings?: { extension: string; count: number };
  requiredChecks?: BuildQualityCheckKind[];
}

export interface BuildDeliverableCheck {
  path: string;
  passed: boolean;
  detail: string;
  sha256?: string;
  observedPath?: string;
  requirements?: { name: string; verdict: 'passed' | 'failed' | 'unverified'; detail: string }[];
  qualityChecks?: { kind: BuildQualityCheckKind; runId: string; passed: boolean; verdict?: 'passed' | 'failed' | 'unavailable'; detail: string; artifactPath?: string; artifactSha256?: string }[];
}

const MAX_OUTPUTS = 32;

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function string(value: unknown, limit: number): string {
  if (typeof value !== 'string' || !value.length || value.length > limit || value.includes('\0')) {
    throw new Error('Invalid value in the approved Build deliverables.');
  }
  return value;
}

export function validateBuildDeliverables(value: unknown): BuildDeliverable[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length > MAX_OUTPUTS) throw new Error('A Build request supports up to 32 deliverables.');
  const paths = new Set<string>();
  const outputs = value.map((raw): BuildDeliverable => {
    if (!object(raw)) throw new Error('Invalid Build deliverable.');
    const known = ['path', 'operation', 'format', 'contains', 'facts', 'unique', 'documentTitle', 'sections', 'jsonFields', 'role', 'csvHeaders', 'siblings', 'requiredChecks'];
    if (Object.keys(raw).some(key => !known.includes(key))) throw new Error('Unrecognized Build deliverable rule.');
    const name = string(raw.path, 512).replace(/\\/g, '/');
    const parts = name.split('/');
    if (parts.some(part => !part || part === '.' || /[. ]$/.test(part) || /[<>:"|?*\x00-\x1f]/.test(part)
      || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
      throw new Error('Use an exact file path inside the Build workspace.');
    }
    if (paths.has(name.toLowerCase())) throw new Error('A Build file may only be specified once.');
    paths.add(name.toLowerCase());
    if (raw.operation !== 'create' && raw.operation !== 'update' && raw.operation !== 'verify') {
      throw new Error('Choose create, update or verify for each deliverable.');
    }
    const rule: BuildDeliverable = { path: name, operation: raw.operation };
    if (raw.format !== undefined) {
      if (raw.format !== 'text' && raw.format !== 'json' && raw.format !== 'csv') throw new Error('Unsupported Build file format.');
      rule.format = raw.format;
    }
    if (raw.contains !== undefined) rule.contains = string(raw.contains, 2048);
    if (raw.unique !== undefined) {
      if (typeof raw.unique !== 'boolean' || rule.operation !== 'create') throw new Error('Use unique on a newly created output.');
      rule.unique = raw.unique;
    }
    if (raw.documentTitle !== undefined) rule.documentTitle = string(raw.documentTitle, 256);
    if (raw.sections !== undefined) {
      if (!Array.isArray(raw.sections) || !raw.sections.length || raw.sections.length > 32) throw new Error('Use 1 to 32 Markdown section headings.');
      rule.sections = raw.sections.map(section => string(section,256));
      if (new Set(rule.sections).size !== rule.sections.length) throw new Error('Use distinct section names.');
    }
    if (raw.facts !== undefined) {
      if (!Array.isArray(raw.facts) || !raw.facts.length || raw.facts.length > 32) throw new Error('Specify 1 to 32 labeled fact checks.');
      const labels = new Set<string>();
      rule.facts = raw.facts.map(fact => {
        if (!object(fact) || Object.keys(fact).some(key => !['label','expected','source'].includes(key)) || ('expected' in fact) === ('source' in fact)) throw new Error('Give each fact one expected value or JSON source.');
        const label = string(fact.label, 128).trim();
        if (!label || /[:\r\n]/.test(label) || labels.has(label.toLowerCase())) throw new Error('Use distinct single-line fact labels.');
        labels.add(label.toLowerCase());
        if ('source' in fact) {
          if (!object(fact.source) || Object.keys(fact.source).some(key => key !== 'path' && key !== 'pointer')) throw new Error('Invalid fact source.');
          const source = validateBuildDeliverables([{path:fact.source.path,operation:'verify'}])![0].path;
          const pointer = string(fact.source.pointer,512);
          if (source.toLowerCase() === name.toLowerCase() || !pointer.startsWith('/') || /~(?![01])/.test(pointer)) throw new Error('Choose a separate source file and a JSON Pointer such as /version.');
          return {label,source:{path:source,pointer}};
        }
        const expected = string(fact.expected, 512).trim();
        if (!expected || /[\r\n]/.test(expected)) throw new Error('Use single-line expected values.');
        return { label, expected };
      });
    }
    if (raw.jsonFields !== undefined) {
      if (!object(raw.jsonFields) || !Object.keys(raw.jsonFields).length || Object.keys(raw.jsonFields).length > 32) throw new Error('Invalid JSON field rules.');
      rule.jsonFields = Object.fromEntries(Object.entries(raw.jsonFields).sort(([a],[b]) => a.localeCompare(b))
        .map(([key, val]) => [string(key, 128), val === null || typeof val === 'boolean' || (typeof val === 'number' && Number.isFinite(val)) ? val : string(val, 512)]));
    }
    if (raw.role !== undefined) {
      if (!object(raw.role)) throw new Error('Invalid JSON role rule.');
      rule.role = { field: string(raw.role.field, 128), value: string(raw.role.value, 512) };
    }
    if (rule.role || rule.jsonFields) {
      if (rule.format && rule.format !== 'json') throw new Error('JSON field rules require a JSON file.');
      rule.format = 'json';
    }
    if (raw.csvHeaders !== undefined) {
      if ((rule.format && rule.format !== 'csv') || !Array.isArray(raw.csvHeaders) || !raw.csvHeaders.length || raw.csvHeaders.length > 64) throw new Error('Invalid CSV header rule.');
      rule.format = 'csv';
      rule.csvHeaders = raw.csvHeaders.map(cell => string(cell, 128));
    }
    if (raw.siblings !== undefined) {
      if (!object(raw.siblings) || typeof raw.siblings.count !== 'number' || !Number.isInteger(raw.siblings.count)
        || raw.siblings.count < 1 || raw.siblings.count > 10000 || !/^\.[a-z0-9]{1,16}$/i.test(string(raw.siblings.extension, 17))) {
        throw new Error('Invalid file group. Specify an extension and a positive file count.');
      }
      rule.siblings = { extension: raw.siblings.extension as string, count: raw.siblings.count };
    }
    if (raw.requiredChecks !== undefined) {
      const kinds = ['typecheck', 'lint', 'test', 'build', 'runtime-health', 'preview'] as const;
      if (!Array.isArray(raw.requiredChecks) || !raw.requiredChecks.length || raw.requiredChecks.length > kinds.length
        || !raw.requiredChecks.every(kind => kinds.includes(kind))) throw new Error('Unsupported required Build quality check.');
      rule.requiredChecks = [...new Set(raw.requiredChecks as BuildQualityCheckKind[])];
    }
    return rule;
  });
  return outputs.length ? outputs : undefined;
}
