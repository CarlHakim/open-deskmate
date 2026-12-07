import { createHash } from 'node:crypto';
import { toolDescription } from './tool-wording.js';

type Schema = Record<string, unknown> & { type: 'object' };
type Definition = { name: string; description?: string; inputSchema: Record<string, unknown> };
type Validator = (input: unknown) => { valid: boolean; errorMessage?: string };

/** Listing and invocation use the same schema. Fingerprints distinguish wording changes from API changes. */
export function createToolCatalog(
  definitions: Definition[],
  compile: (schema: Schema) => Validator,
  rejectExtraFields = false,
) {
  const validators = new Map<string, Validator>();
  const digest = (value: string) => createHash('sha256').update(value).digest('hex');
  const tools = definitions.map(definition => {
    if (validators.has(definition.name)) throw new Error('Duplicate tool name: ' + definition.name);
    const schema: Schema = { ...(rejectExtraFields ? { additionalProperties: false } : {}), ...definition.inputSchema, type: 'object' };
    validators.set(definition.name, compile(schema));
    const description = definition.description ?? toolDescription(definition.name, process.env.OPENDESKMATE_TOOL_WORDING === 'examples' ? 'examples' : 'standard');
    return {
      ...definition,
      description,
      inputSchema: schema,
      _meta: {
        'opendeskmate/schema': digest(JSON.stringify(schema)),
        'opendeskmate/description': digest(description ?? ''),
      },
    };
  });
  return {
    tools,
    validate(name: string, value: unknown): string | undefined {
      const validate = validators.get(name);
      if (!validate) return 'Unknown tool: ' + name;
      const checked = validate(value);
      return checked.valid ? undefined : 'Invalid input for ' + name + ': ' + checked.errorMessage;
    },
  };
}

export function invalidToolInput(message: string) {
  return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ code: 'invalid_tool_input', message }) }] };
}
