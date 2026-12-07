import type { BuildQualityCheckKind } from './build-mode';

/** User-approved output, relative to the selected Build project. */
export interface BuildDeliverable {
  path: string;
  operation: 'create' | 'update' | 'verify';
  format?: 'text' | 'json' | 'csv';
  contains?: string;
  jsonFields?: Record<string, string>;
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
    const known = ['path', 'operation', 'format', 'contains', 'jsonFields', 'role', 'csvHeaders', 'siblings', 'requiredChecks'];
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
    if (raw.jsonFields !== undefined) {
      if (!object(raw.jsonFields) || !Object.keys(raw.jsonFields).length || Object.keys(raw.jsonFields).length > 32) throw new Error('Invalid JSON field rules.');
      rule.jsonFields = Object.fromEntries(Object.entries(raw.jsonFields).sort(([a],[b]) => a.localeCompare(b))
        .map(([key, val]) => [string(key, 128), string(val, 512)]));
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
