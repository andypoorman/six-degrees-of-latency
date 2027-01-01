import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { actors, expectedDegrees, idOf, movies, roles, writeFixture } from './fixture.ts';
import { buildGraph } from './imdb.ts';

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

describe('IMDb conversion', () => {
  const raw: Record<string, string[]> = {
    'title.ratings': ['tconst\taverageRating\tnumVotes', 'tt1\t7.0\t5000', 'tt2\t6.0\t10', 'tt3\t8.0\t9000', 'tt4\t8.0\t9000'],
    'title.basics': [
      'tconst\ttitleType\tprimaryTitle\toriginalTitle\tisAdult\tstartYear\tendYear\truntimeMinutes\tgenres',
      'tt1\tmovie\t"Sr."\tx\t0\t2022\t\\N\t90\tDrama',
      'tt2\tmovie\tKalamazoo?\tx\t0\t2006\t\\N\t90\tDrama',
      'tt3\ttvSeries\tThe Big Bang Theory\tx\t0\t2007\t\\N\t90\tDrama',
      'tt4\tmovie\tAdult\tx\t1\t2001\t\\N\t90\tAdult',
    ],
    'title.principals': [
      'tconst\tordering\tnconst\tcategory\tjob\tcharacters',
      'tt1\t1\tnm1\tactor\t\\N\t["A"]',
      'tt1\t2\tnm1\tactor\t\\N\t["B"]', // same actor, second role
      'tt1\t3\tnm2\tactress\t\\N\t["C"]',
      'tt1\t4\tnm3\tdirector\t\\N\t\\N',
      'tt1\t5\tnm9\tactor\t\\N\t["Missing from name.basics"]',
      'tt2\t1\tnm2\tactress\t\\N\t["D"]',
      'tt3\t1\tnm4\tactor\t\\N\t["E"]',
    ],
    'name.basics': [
      'nconst\tprimaryName\tbirthYear\tdeathYear\tprimaryProfession\tknownForTitles',
      'nm1\tPenélope Cruz\t1974\t\\N\tactor\ttt1',
      'nm2\tMayim Bialik\t\\N\t\\N\tactress\ttt1',
      'nm3\tChris Smith\t1970\t\\N\tdirector\ttt1',
      'nm4\tJim Parsons\t1973\t\\N\tactor\ttt3',
    ],
  };

  async function build(minVotes: number, files = raw) {
    await mkdir(join(dir, 'raw'), { recursive: true });
    for (const [name, rows] of Object.entries(files)) {
      await writeFile(join(dir, 'raw', `${name}.tsv.gz`), gzipSync(`${rows.join('\n')}\n`));
    }
    return buildGraph(join(dir, 'raw'), join(dir, 'graph'), { minVotes });
  }

  test('keeps popular movies, their actors and one link per pair', async () => {
    expect(await build(1000)).toEqual({ movies: 1, actors: 2, roles: 2 });
    expect(await lines('graph', 'movies.csv')).toEqual([
      ':ID,:LABEL,title:String,year:Int',
      '"tt1","Movie","""Sr.""",2022',
    ]);
    expect(await lines('graph', 'actors.csv')).toEqual([
      ':ID,:LABEL,name:String,birthYear:Int',
      '"nm1","Actor","Penélope Cruz",1974',
      '"nm2","Actor","Mayim Bialik",',
    ]);
    expect(await lines('graph', 'acted-in.csv')).toEqual([
      ':ID,:START_ID,:END_ID,:TYPE',
      '"nm1-tt1","nm1","tt1","ACTED_IN"',
      '"nm2-tt1","nm2","tt1","ACTED_IN"',
    ]);
  });

  test('keeps every movie when there is no vote minimum', async () => {
    expect(await build(0)).toEqual({ movies: 2, actors: 2, roles: 3 });
  });

  test('stops if IMDb changes its columns, leaving the previous graph alone', async () => {
    await build(1000);
    const changed = { ...raw, 'name.basics': ['nconst\tsomethingElse', 'nm1\tx'] };

    await expect(build(1000, changed)).rejects.toThrow('unexpected columns');
    expect(await lines('graph', 'movies.csv')).toHaveLength(2);
  });

  test('stops on a truncated download', async () => {
    await build(1000);
    const path = join(dir, 'raw', 'name.basics.tsv.gz');
    await writeFile(path, (await readFile(path)).subarray(0, 60));

    await expect(buildGraph(join(dir, 'raw'), join(dir, 'graph'), { minVotes: 0 })).rejects.toThrow();
  });
});
