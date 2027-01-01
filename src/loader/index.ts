import { GetLoaderJobStatusCommand, StartLoaderJobCommand } from '@aws-sdk/client-neptunedata';
import { z } from 'zod';
import { createNeptuneClient, readEnv } from '../neptune.ts';
import { graphPrefix, loaderRequest, startResponse } from './protocol.ts';

const env = readEnv({
  AWS_REGION: z.string(),
  DATA_BUCKET: z.string(),
  LOAD_ROLE_ARN: z.string(),
});
const client = createNeptuneClient();

/** Neptune is only reachable inside the VPC, so this starts and checks loads on our behalf. */
export async function handler(event: unknown) {
  const request = loaderRequest.parse(event);

  if (request.action === 'status') {
    const { payload } = await client.send(
      new GetLoaderJobStatusCommand({ loadId: request.loadId, errors: true }),
    );
    return payload;
  }

  const { payload } = await client.send(
    new StartLoaderJobCommand({
      source: `s3://${env.DATA_BUCKET}/${graphPrefix(request.graph)}`,
      format: 'opencypher',
      s3BucketRegion: env.AWS_REGION as never,
      iamRoleArn: env.LOAD_ROLE_ARN,
      // Always read the files again: the default skips any source it has loaded before
      mode: 'NEW',
      updateSingleCardinalityProperties: true,
      userProvidedEdgeIds: true,
      failOnError: true,
    }),
  );
  return startResponse.parse(payload);
}
