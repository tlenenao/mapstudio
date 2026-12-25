import { request } from '../api/envelope.ts';
import { apiErrorCodeSchema } from '../api/index.ts';
import { z } from '../schema/zod.ts';
import { assistContextSchema } from './catalogue.ts';
import { MAX_PROBLEMS, MAX_REPLY, replyProblemSchema } from './check.ts';

/** What the browser asks of the service. No field for a token, a header or the name of a person. */
export const turnRequestSchema = request(
  z.strictObject({
    request: z.string().trim().min(1).max(1000),
    context: assistContextSchema,
    history: z.array(z.strictObject({ request: z.string().max(1000), say: z.string().max(600) })).max(6),
    step: z.int().min(1).max(3),
    repair: z
      .strictObject({
        answer: z.string().max(MAX_REPLY),
        problems: z
          .array(z.strictObject({ code: replyProblemSchema, path: z.string().max(200) }))
          .min(1)
          .max(MAX_PROBLEMS),
      })
      .nullable(),
  }),
);
export type TurnRequest = z.infer<typeof turnRequestSchema>;

/** The answer is `application/x-ndjson`, one of these on each line. The last one is `text` or `error`. */
export const turnEventSchema = z.union([
  // A piece of the explanation, as it comes.
  z.strictObject({ say: z.string().max(MAX_REPLY) }),
  z.strictObject({ text: z.string().max(MAX_REPLY) }),
  z.strictObject({ error: apiErrorCodeSchema }),
]);
export type TurnEvent = z.infer<typeof turnEventSchema>;
