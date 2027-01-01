import { expect, test, vi } from 'vitest';
import { Graph, type RunQuery } from './graph.ts';
import { handleRequest } from './router.ts';

async function send(
  httpMethod: string,
  path: string,
  { body, rows = [], limit }: { body?: unknown; rows?: Record<string, unknown>[]; limit?: string } = {},
  run = vi.fn<RunQuery>().mockResolvedValue(rows),
) {
  const response = await handleRequest(new Graph(run), {
    httpMethod,
    path,
    body: body === undefined ? null : JSON.stringify(body),
    isBase64Encoded: false,
    queryStringParameters: limit === undefined ? null : { limit },
  });
  return {
    run,
    statusCode: response.statusCode,
    body: response.body ? JSON.parse(response.body) : undefined,
  };
}

const bacon = { id: 'nm0000102', name: 'Kevin Bacon', birthYear: 1958 };

test('creates a node with parameterized values', async () => {
  const { run, statusCode, body } = await send('POST', '/actors', { body: bacon, rows: [bacon] });

  expect(statusCode).toBe(201);
  expect(body).toEqual(bacon);
  expect(run).toHaveBeenCalledWith(
    'CREATE (n:Actor {`~id`: $id, name: $name, birthYear: $birthYear}) RETURN id(n) AS id, n.name AS name, n.birthYear AS birthYear',
    bacon,
  );
});

test('drops missing properties from responses', async () => {
  const { statusCode, body } = await send('GET', '/actors/nm0000102', {
    rows: [{ ...bacon, birthYear: null }],
  });

  expect(statusCode).toBe(200);
  expect(body).toEqual({ id: bacon.id, name: bacon.name });
});

test('PUT removes properties left out of the body', async () => {
  const { run } = await send('PUT', '/movies/tt0087277', {
    body: { title: 'Footloose' },
    rows: [{ id: 'tt0087277', title: 'Footloose', year: null }],
  });

  expect(run.mock.calls[0]?.[0]).toContain('SET n.title = $title REMOVE n.year RETURN');
});

test('lists with a default and a custom limit', async () => {
  expect((await send('GET', '/movies')).run.mock.calls[0]?.[0]).toMatch(/LIMIT 25$/);
  expect((await send('GET', '/movies', { limit: '5' })).run.mock.calls[0]?.[0]).toMatch(/LIMIT 5$/);
});

test.each([
  ['DELETE', '/actors/nm1'],
  ['DELETE', '/movies/tt1/cast/nm1'],
])('%s %s returns 204', async (method, path) => {
  const { run, statusCode } = await send(method, path);

  expect(statusCode).toBe(204);
  expect(run).toHaveBeenCalledOnce();
});

test('adds to the cast, or 404s when either end is missing', async () => {
  expect((await send('PUT', '/movies/tt1/cast/nm1', { rows: [{ id: 'e1' }] })).statusCode).toBe(204);
  expect((await send('PUT', '/movies/tt1/cast/nm1')).statusCode).toBe(404);
});

test.each([
  ['GET', '/actors/nm1', undefined, 404],
  ['PUT', '/actors/nm1', { name: 'Nobody' }, 404],
])('%s %s returns 404 for a missing node', async (method, path, body, expected) => {
  expect((await send(method, path, { body })).statusCode).toBe(expected);
});

test.each([
  ['GET', '/nope', undefined, 404],
  ['GET', '/actors/nm1/cast', undefined, 404],
  ['PATCH', '/actors', undefined, 405],
  ['GET', '/actors/tt1', undefined, 400],
  ['POST', '/actors', undefined, 400],
  ['POST', '/actors', { name: 'No ID' }, 400],
  ['POST', '/actors', { id: 'nm1' }, 400],
  ['POST', '/actors', { id: 'nm1', name: 'X', birthYear: '1958' }, 400],
  ['POST', '/actors', { id: 'nm1', name: 'X', 'a}) DETACH DELETE n //': 'x' }, 400],
  ['POST', '/actors', { id: 'nm1', name: 'X', constructor: 'x' }, 400],
])('%s %s with %j is rejected before querying', async (method, path, body, expected) => {
  const { run, statusCode } = await send(method, path, { body });

  expect(statusCode).toBe(expected);
  expect(run).not.toHaveBeenCalled();
});

test.each(['0', '101', '1.5', 'abc', ''])('rejects limit=%j', async (limit) => {
  expect((await send('GET', '/actors', { limit })).statusCode).toBe(400);
});

test.each([
  ['DuplicateDataException', 'duplicate', 409],
  ['BadRequestException', 'Cannot create node; id already in use.', 409], // seen on a real cluster
  ['BadRequestException', 'Something else', 500],
])('maps %s "%s" to %i', async (name, message, expected) => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const error = Object.assign(new Error(message), { name });
  const { statusCode } = await send('POST', '/actors', { body: bacon }, vi.fn<RunQuery>().mockRejectedValue(error));

  expect(statusCode).toBe(expected);
  log.mockRestore();
});

test('hides unexpected errors from callers', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { statusCode, body } = await send('GET', '/actors', {}, vi.fn<RunQuery>().mockRejectedValue(new Error('secret host')));

  expect(statusCode).toBe(500);
  expect(body).toEqual({ message: 'Internal server error' });
  expect(log).toHaveBeenCalledOnce();
  log.mockRestore();
});
