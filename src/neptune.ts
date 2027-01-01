import { NeptunedataClient } from '@aws-sdk/client-neptunedata';
import { z } from 'zod';

/** Reads the Lambda's environment, failing at startup if anything is missing. */
export const readEnv = <T extends z.ZodRawShape>(shape: T) => z.object(shape).parse(process.env);

export function createNeptuneClient() {
  const { NEPTUNE_ENDPOINT } = readEnv({ NEPTUNE_ENDPOINT: z.url() });
  return new NeptunedataClient({ endpoint: NEPTUNE_ENDPOINT });
}
