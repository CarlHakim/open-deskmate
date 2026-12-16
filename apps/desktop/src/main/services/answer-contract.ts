import { z } from 'zod';
import { validateAnswerSchema, type TaskResult } from '@accomplish/shared';

export function prepareAnswerVerifier(schema: object) {
  const checked = validateAnswerSchema(schema);
  const verifier = z.fromJSONSchema(checked as Parameters<typeof z.fromJSONSchema>[0]);
  return (answer: string): NonNullable<TaskResult['answerSchemaCheck']> => {
    try {
      if (!answer.trim() || Buffer.byteLength(answer) > 256 * 1024) throw new Error('Expected a JSON answer of up to 256 KiB.');
      const text = answer.trim();
      const fenced = /^\x60\x60\x60(?:json)?\s*\n([\s\S]*?)\n\x60\x60\x60$/i.exec(text);
      let value: unknown;
      try { value = JSON.parse(fenced ? fenced[1] : text); } catch { throw new Error('The final reply is not a single JSON document.'); }
      const result = verifier.safeParse(value);
      if (!result.success) throw new Error(result.error.issues.slice(0,8).map(issue =>
        (issue.path.length ? issue.path.join('.') : 'answer') + ' — ' + issue.message).join('; '));
      return {passed:true,detail:'The final reply matches the approved JSON schema.'};
    } catch (issue) { return {passed:false,detail:issue instanceof Error ? issue.message : 'The answer could not be verified.'}; }
  };
}
