import { z } from 'zod';

/** Runs one openCypher query and returns its rows. */
export type RunQuery = (
  query: string,
  parameters?: Record<string, unknown>,
) => Promise<Record<string, unknown>[]>;

export type Properties = Record<string, string | number>;

export interface EntityType {
  readonly label: string;
  /** IMDb identifiers double as Neptune node IDs */
  readonly id: z.ZodString;
  /** The only properties the API reads or writes, so these names are safe to put in queries */
  readonly properties: z.ZodObject;
}

const text = z.string().trim().min(1);

export const actors = {
  label: 'Actor',
  id: z.string().regex(/^nm\d+$/, 'must look like nm0000102'),
  properties: z.strictObject({ name: text, birthYear: z.int().optional() }),
} satisfies EntityType;

export const movies = {
  label: 'Movie',
  id: z.string().regex(/^tt\d+$/, 'must look like tt0087277'),
  properties: z.strictObject({ title: text, year: z.int().optional() }),
} satisfies EntityType;

/** Neptune returns null for missing properties - drop them from responses. */
const compact = (row: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));

const projection = (type: EntityType, variable: string) =>
  [
    `id(${variable}) AS id`,
    ...Object.keys(type.properties.shape).map((key) => `${variable}.${key} AS ${key}`),
  ].join(', ');

export class Graph {
  readonly #run: RunQuery;

  constructor(run: RunQuery) {
    this.#run = run;
  }

  async list(type: EntityType, limit: number) {
    // Neptune's docs only promise static LIMIT values, so inline the validated integer
    const rows = await this.#run(
      `MATCH (n:${type.label}) RETURN ${projection(type, 'n')} LIMIT ${limit}`,
    );
    return rows.map(compact);
  }

  async get(type: EntityType, id: string) {
    const [row] = await this.#run(
      `MATCH (n:${type.label}) WHERE id(n) = $id RETURN ${projection(type, 'n')}`,
      { id },
    );
    return row && compact(row);
  }

  async create(type: EntityType, id: string, properties: Properties) {
    const assignments = Object.keys(properties).map((key) => `${key}: $${key}`);
    const [row] = await this.#run(
      `CREATE (n:${type.label} {${['`~id`: $id', ...assignments].join(', ')}}) RETURN ${projection(type, 'n')}`,
      { id, ...properties },
    );
    return row && compact(row);
  }

  /** Replaces every property. Returns undefined if the node doesn't exist. */
  async replace(type: EntityType, id: string, properties: Properties) {
    const set = Object.keys(properties).map((key) => `n.${key} = $${key}`);
    const remove = Object.keys(type.properties.shape)
      .filter((key) => !(key in properties))
      .map((key) => `n.${key}`);
    const [row] = await this.#run(
      [
        `MATCH (n:${type.label}) WHERE id(n) = $id`,
        set.length > 0 && `SET ${set.join(', ')}`,
        remove.length > 0 && `REMOVE ${remove.join(', ')}`,
        `RETURN ${projection(type, 'n')}`,
      ]
        .filter(Boolean)
        .join(' '),
      { id, ...properties },
    );
    return row && compact(row);
  }

  /** Deletes a node along with its relationships. */
  async delete(type: EntityType, id: string) {
    await this.#run(`MATCH (n:${type.label}) WHERE id(n) = $id DETACH DELETE n`, { id });
  }

  async cast(movieId: string, limit: number) {
    const rows = await this.#run(
      `MATCH (a:Actor)-[:ACTED_IN]->(m:Movie) WHERE id(m) = $movieId RETURN DISTINCT ${projection(actors, 'a')} LIMIT ${limit}`,
      { movieId },
    );
    return rows.map(compact);
  }

  /** Returns false if either the actor or the movie doesn't exist. */
  async addToCast(movieId: string, actorId: string) {
    const rows = await this.#run(
      'MATCH (a:Actor), (m:Movie) WHERE id(a) = $actorId AND id(m) = $movieId MERGE (a)-[r:ACTED_IN]->(m) RETURN id(r) AS id',
      { actorId, movieId },
    );
    return rows.length > 0;
  }

  async removeFromCast(movieId: string, actorId: string) {
    await this.#run(
      'MATCH (a:Actor)-[r:ACTED_IN]->(m:Movie) WHERE id(a) = $actorId AND id(m) = $movieId DELETE r',
      { actorId, movieId },
    );
  }
}
