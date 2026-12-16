import { validateBuildDeliverables, type BuildDeliverable } from './build-deliverables';

export interface ChatDelivery {
  id: string;
  files?: BuildDeliverable[];
  answerSchema?: object;
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const scalar = (value: unknown) => value === null || typeof value === 'boolean' || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));

/** The same local schema subset is checked on both sides of IPC. No references, code or regex evaluation. */
export function validateAnswerSchema(value: unknown): object {
  if (!isRecord(value) || JSON.stringify(value).length > 16000) throw new Error('Use a JSON Schema object of up to 16,000 characters.');
  let nodes = 0;
  function visit(node: unknown, depth: number) {
    if (!isRecord(node) || ++nodes > 128 || depth > 10 || Object.keys(node).some(key =>
      !['type', 'properties', 'items', 'required', 'additionalProperties', 'enum', 'const', 'description'].includes(key))) throw new Error('Unsupported or overly complex answer schema.');
    if (!['object', 'array', 'string', 'integer', 'number', 'boolean', 'null'].includes(String(node.type))) throw new Error('Give every answer schema node a supported JSON type.');
    if (node.properties !== undefined) {
      if (node.type !== 'object' || !isRecord(node.properties)) throw new Error('Use properties on an object schema.');
      for (const [name, child] of Object.entries(node.properties)) {
        if (!name || ['__proto__','constructor','prototype'].includes(name)) throw new Error('Invalid answer schema field.');
        visit(child, depth + 1);
      }
    }
    if (node.required !== undefined && (!Array.isArray(node.required) || node.required.some(name => typeof name !== 'string'
        || !isRecord(node.properties) || !Object.hasOwn(node.properties, name)))) throw new Error('Declare each required answer field in properties.');
    if (node.items !== undefined) {
      if (node.type !== 'array') throw new Error('Use items on an array schema.');
      visit(node.items, depth + 1);
    }
    if (node.additionalProperties !== undefined && (node.type !== 'object' || typeof node.additionalProperties !== 'boolean')) throw new Error('Use a boolean additionalProperties rule on an object.');
    if (node.enum !== undefined && (!Array.isArray(node.enum) || !node.enum.length || !node.enum.every(scalar))) throw new Error('Use a nonempty list of scalar enum values.');
    if (Object.hasOwn(node,'const') && !scalar(node.const)) throw new Error('Use a scalar const value.');
    if (node.description !== undefined && typeof node.description !== 'string') throw new Error('Invalid description in answer schema.');
  }
  visit(value, 0);
  return value;
}

export function validateChatDelivery(value: unknown): ChatDelivery | undefined {
  if (value === undefined) return;
  if (!isRecord(value) || Object.keys(value).some(key => !['id','files','answerSchema'].includes(key))
      || typeof value.id !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value.id)) throw new Error('Invalid Chat output request.');
  const files = validateBuildDeliverables(value.files);
  if (files?.some(file => file.requiredChecks?.length)) throw new Error('Use Build Mode for project commands and preview checks.');
  const answerSchema = value.answerSchema === undefined ? undefined : validateAnswerSchema(value.answerSchema);
  if (!files && !answerSchema) throw new Error('Add a file or a JSON answer schema.');
  return { id: value.id, ...(files && {files}), ...(answerSchema && {answerSchema}) };
}
