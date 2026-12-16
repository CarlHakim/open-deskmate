import type { GatewayConnectorExtensionConfig as Config, MessagingActionSpec } from '@accomplish/shared';
import { z } from 'zod';
import { listMessagingActions, validateMessagingArgs } from './messaging-catalog';

const id = z.string().trim().min(1).max(128);
const extra = {
  schedule: {
    description:
      'Schedule a text message. Use ISO 8601 with an explicit UTC offset. The app must be running at delivery time.',
    risk: 'send',
    targetRequired: true,
    validator: z.strictObject({
      text: z.string().trim().min(1).max(20000),
      at: z.iso.datetime({ offset: true }),
    }),
  },
  send_choices: {
    description:
      'Send a question with numbered reply options as plain text. The answer arrives as a new message.',
    risk: 'send',
    targetRequired: true,
    validator: z.strictObject({
      question: z.string().trim().min(1).max(650),
      options: z
        .array(
          z
            .string()
            .trim()
            .min(1)
            .max(100)
            .regex(/^[^\n\r]+$/),
        )
        .min(2)
        .max(8),
    }),
  },
  get_delivery_status: {
    description: 'Check a delivery or scheduled message by its receipt ID. Accepted does not mean read.',
    risk: 'read',
    targetRequired: false,
    validator: z.strictObject({ deliveryId: id }),
  },
  cancel_schedule: {
    description: 'Cancel a pending message scheduled by this agent.',
    risk: 'write',
    targetRequired: false,
    validator: z.strictObject({ deliveryId: id }),
  },
  get_attachment_chunk: {
    description:
      'Read up to 8 KiB from a download in this task by its receipt ID. Use nextOffset to continue.',
    risk: 'read',
    targetRequired: false,
    validator: z.strictObject({ attachmentId: id, offset: z.number().int().min(0).optional() }),
  },
} as const;
const localActions: MessagingActionSpec[] = Object.entries(extra).map(([action, { validator, ...spec }]) => {
  const { $schema: _, ...inputSchema } = z.toJSONSchema(validator, { target: 'draft-7' });
  return { action, ...spec, inputSchema };
});
export function messagingOperations(config: Config) {
  const available = listMessagingActions(config.id, config);
  return [
    ...available,
    ...localActions.filter(
      (a) => a.action !== 'get_attachment_chunk' || available.some((s) => s.action === 'download_attachment'),
    ),
  ];
}
export function messagingArguments(config: Config, action: string, input: unknown): Record<string, unknown> {
  if (Object.hasOwn(extra, action)) {
    const result = extra[action as keyof typeof extra].validator.safeParse(input ?? {});
    if (!result.success)
      throw Error(
        'Invalid ' + action + ' arguments. Check messaging_discover for required fields and formats.',
      );
    return result.data;
  }
  return validateMessagingArgs(config.id, action, input, config);
}
