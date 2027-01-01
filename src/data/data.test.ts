import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { actors, expectedDegrees, idOf, movies, roles, writeFixture } from './fixture.ts';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'six-degrees-test-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const lines = async (...path: string[]) =>
  (await readFile(join(dir, ...path), 'utf8')).trimEnd().split('\n');

describe('fixture', () => {
  test('only links actors and movies that exist, once each', () => {
    const ids = new Set([...actors, ...movies].map(({ id }) => id));
    for (const { actorId, movieId } of roles) {
      expect(ids).toContain(actorId);
      expect(ids).toContain(movieId);
    }
    expect(ids.size).toBe(actors.length + movies.length);
    expect(new Set(roles.map((role) => `${role.actorId}-${role.movieId}`)).size).toBe(roles.length);
  });

  function degrees(from: string, to: string): number | null {
    const distance = new Map([[from, 0]]);
    const queue = [from];
    for (const actor of queue) {
      const next = (distance.get(actor) ?? 0) + 1;
      for (const { movieId } of roles.filter((role) => role.actorId === actor)) {
        for (const { actorId } of roles.filter((role) => role.movieId === movieId)) {
          if (distance.has(actorId)) continue;
          distance.set(actorId, next);
          queue.push(actorId);
        }
      }
    }
    return distance.get(to) ?? null;
  }

  test.each(expectedDegrees)('%s to %s is %j', (from, to, expected) => {
    expect(degrees(idOf(from), idOf(to))).toBe(expected);
    expect(degrees(idOf(to), idOf(from))).toBe(expected);
  });

  test('writes CSVs with names quoted', async () => {
    await writeFixture(join(dir, 'fixture'));

    expect(await readdir(join(dir, 'fixture'))).toEqual(['acted-in.csv', 'actors.csv', 'movies.csv']);
    expect(await lines('fixture', 'actors.csv')).toContain(
      `"${idOf('"Weird Al" Yankovic')}","Actor","""Weird Al"" Yankovic",1959`,
    );
    expect(await lines('fixture', 'actors.csv')).toHaveLength(actors.length + 1);
  });
});
