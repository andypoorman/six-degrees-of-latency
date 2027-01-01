import { ExecuteOpenCypherQueryCommand } from '@aws-sdk/client-neptunedata';
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { createNeptuneClient } from '../neptune.ts';
import { Graph } from './graph.ts';
import { handleRequest } from './router.ts';

const client = createNeptuneClient();

const graph = new Graph(async (openCypherQuery, parameters = {}) => {
  const { results } = await client.send(
    new ExecuteOpenCypherQueryCommand({
      openCypherQuery,
      parameters: JSON.stringify(parameters),
    }),
  );
  return (results ?? []) as Record<string, unknown>[];
});

export const handler: APIGatewayProxyHandler = (event) => handleRequest(graph, event);
