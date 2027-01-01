import { z } from 'zod';

/** What the loader Lambda accepts. */
export const loaderRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('start'), graph: z.string().regex(/^[\w-]+$/) }),
  z.strictObject({ action: z.literal('status'), loadId: z.string().min(1) }),
]);

export type LoaderRequest = z.infer<typeof loaderRequest>;

export const startResponse = z.object({ loadId: z.string() });

/** The parts of Neptune's status payload we use. Unknown fields are kept for error output. */
export const statusResponse = z.looseObject({
  overallStatus: z.looseObject({
    status: z.string(),
    totalRecords: z.number().optional(),
    totalTimeSpent: z.number().optional(),
  }),
});

/** Where a graph's files live in the data bucket. */
export const graphPrefix = (graph: string) => `graph/${graph}/`;

// Neptune has many failure statuses, so anything that isn't one of these is final
const running = new Set(['LOAD_NOT_STARTED', 'LOAD_IN_QUEUE', 'LOAD_IN_PROGRESS']);

export function loadState(status: string): 'running' | 'done' | 'failed' {
  if (status === 'LOAD_COMPLETED') return 'done';
  return running.has(status) ? 'running' : 'failed';
}
