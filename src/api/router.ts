import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { z } from 'zod';
import { actors, movies, type EntityType, type Graph, type Properties } from './graph.ts';

const limitSchema = z
  .string()
  .regex(/^\d+$/, 'must be a whole number')
  .transform(Number)
  .pipe(z.number().min(1).max(100))
  .default(25);

const collections = new Map<string, EntityType>([
  ['actors', actors],
  ['movies', movies],
]);

export type Request = Pick<
  APIGatewayProxyEvent,
  'httpMethod' | 'path' | 'body' | 'isBase64Encoded' | 'queryStringParameters'
>;

class HttpError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

const json = (statusCode: number, body: unknown): APIGatewayProxyResult => ({
  statusCode,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const noContent: APIGatewayProxyResult = { statusCode: 204, body: '' };

const notFound = () => new HttpError(404, 'Not found');
const methodNotAllowed = () => new HttpError(405, 'Method not allowed');

/** Validates input, turning the first problem into a 400. */
function parse<T extends z.ZodType>(schema: T, input: unknown, name = 'body'): z.output<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const [issue] = result.error.issues;
  const path = issue?.path.join('.') || name;
  throw new HttpError(400, `${path}: ${issue?.message ?? 'Invalid input'}`);
}

const parseLimit = (request: Request) =>
  parse(limitSchema, request.queryStringParameters?.limit, 'limit');

function parseBody(request: Request): unknown {
  const text = request.isBase64Encoded
    ? Buffer.from(request.body ?? '', 'base64').toString('utf8')
    : (request.body ?? '');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Body must be valid JSON');
  }
}

async function route(graph: Graph, request: Request): Promise<APIGatewayProxyResult> {
  const method = request.httpMethod;
  const [collection = '', id, child, childId, ...rest] = request.path.split('/').filter(Boolean);
  const type = collections.get(collection);
  if (!type || rest.length > 0) throw notFound();

  // /{collection}
  if (id === undefined) {
    if (method === 'GET') return json(200, { items: await graph.list(type, parseLimit(request)) });
    if (method === 'POST') {
      const schema = type.properties.extend({ id: type.id });
      const { id: newId, ...properties } = parse(schema, parseBody(request)) as Properties & {
        id: string;
      };
      return json(201, await graph.create(type, newId, properties));
    }
    throw methodNotAllowed();
  }

  parse(type.id, id, 'id');

  // /{collection}/{id}
  if (child === undefined) {
    if (method === 'GET' || method === 'PUT') {
      const entity =
        method === 'GET'
          ? await graph.get(type, id)
          : await graph.replace(
              type,
              id,
              parse(type.properties, parseBody(request)) as Properties,
            );
      if (!entity) throw notFound();
      return json(200, entity);
    }
    if (method === 'DELETE') {
      await graph.delete(type, id);
      return noContent;
    }
    throw methodNotAllowed();
  }

  if (type !== movies || child !== 'cast') throw notFound();

  // /movies/{id}/cast
  if (childId === undefined) {
    if (method !== 'GET') throw methodNotAllowed();
    return json(200, { items: await graph.cast(id, parseLimit(request)) });
  }

  // /movies/{id}/cast/{actorId}
  parse(actors.id, childId, 'actorId');
  if (method === 'PUT') {
    if (!(await graph.addToCast(id, childId))) throw notFound();
    return noContent;
  }
  if (method === 'DELETE') {
    await graph.removeFromCast(id, childId);
    return noContent;
  }
  throw methodNotAllowed();
}

const DUPLICATE_ERRORS = new Set(['DuplicateDataException', 'ConstraintViolationException']);

function isDuplicate(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = 'code' in error ? String(error.code) : '';
  return (
    DUPLICATE_ERRORS.has(error.name) ||
    DUPLICATE_ERRORS.has(code) ||
    // What Neptune actually sends for a duplicate node ID, despite documenting DuplicateDataException
    (error.name === 'BadRequestException' && /id already in use/i.test(error.message))
  );
}

export async function handleRequest(
  graph: Graph,
  request: Request,
): Promise<APIGatewayProxyResult> {
  try {
    return await route(graph, request);
  } catch (error) {
    if (error instanceof HttpError) return json(error.statusCode, { message: error.message });
    if (isDuplicate(error)) return json(409, { message: 'Already exists' });
    console.error(error);
    return json(500, { message: 'Internal server error' });
  }
}
