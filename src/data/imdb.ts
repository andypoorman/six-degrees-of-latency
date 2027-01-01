import { createWriteStream } from 'node:fs';
import { access, mkdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { type Actor, type Movie, replaceDirectory, writeActors, writeMovies, writeRoles } from './csv.ts';
import { readTsv } from './tsv.ts';

const BASE_URL = 'https://datasets.imdbws.com';

const columns = {
  'title.ratings': ['tconst', 'averageRating', 'numVotes'],
  'title.basics': [
    'tconst',
    'titleType',
    'primaryTitle',
    'originalTitle',
    'isAdult',
    'startYear',
    'endYear',
    'runtimeMinutes',
    'genres',
  ],
  'title.principals': ['tconst', 'ordering', 'nconst', 'category', 'job', 'characters'],
  'name.basics': [
    'nconst',
    'primaryName',
    'birthYear',
    'deathYear',
    'primaryProfession',
    'knownForTitles',
  ],
} as const;

type Dataset = keyof typeof columns;
const datasets = Object.keys(columns) as Dataset[];

const datasetPath = (dir: string, dataset: Dataset) => join(dir, `${dataset}.tsv.gz`);
const read = (dir: string, dataset: Dataset) =>
  readTsv(datasetPath(dir, dataset), columns[dataset]);

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

/** Downloads whichever files aren't already there. */
export async function download(dir: string, { refresh = false } = {}) {
  await mkdir(dir, { recursive: true });
  for (const dataset of datasets) {
    const path = datasetPath(dir, dataset);
    if (!refresh && (await exists(path))) {
      console.log(`${dataset}: already downloaded`);
      continue;
    }
    const response = await fetch(`${BASE_URL}/${dataset}.tsv.gz`);
    if (!response.ok || !response.body) {
      throw new Error(`Downloading ${dataset} failed: HTTP ${response.status}`);
    }
    const megabytes = Math.round(Number(response.headers.get('content-length')) / 1e6);
    console.log(`${dataset}: downloading ${megabytes} MB`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(`${path}.partial`));
    await rename(`${path}.partial`, path);
  }
}

// IMDb writes \N for missing values
const optionalYear = z
  .string()
  .regex(/^(\\N|\d{1,4})$/)
  .transform((value) => (value === '\\N' ? undefined : Number(value)));

const movieRow = z.object({
  id: z.string().regex(/^tt\d+$/),
  title: z.string().min(1),
  year: optionalYear,
});

const actorRow = z.object({
  id: z.string().regex(/^nm\d+$/),
  name: z.string().min(1),
  birthYear: optionalYear,
});

/** Turns the downloaded files into a graph of movies and the actors in them. */
export async function buildGraph(rawDir: string, outDir: string, { minVotes }: { minVotes: number }) {
  return replaceDirectory(outDir, async (dir) => {
    let popular: Set<string> | undefined;
    if (minVotes > 0) {
      popular = new Set();
      for await (const lines of read(rawDir, 'title.ratings')) {
        for (const line of lines) {
          const [id = '', , votes] = line.split('\t');
          if (Number(votes) >= minVotes) popular.add(id);
        }
      }
    }

    const casts = new Map<string, Set<string>>();
    async function* movies(): AsyncGenerator<Movie> {
      for await (const lines of read(rawDir, 'title.basics')) {
        for (const line of lines) {
          const [id = '', type, title, , isAdult, year] = line.split('\t');
          if (type !== 'movie' || isAdult !== '0' || (popular && !popular.has(id))) continue;
          casts.set(id, new Set());
          yield movieRow.parse({ id, title, year });
        }
      }
    }
    const movieCount = await writeMovies(dir, movies());

    const wanted = new Set<string>();
    for await (const lines of read(rawDir, 'title.principals')) {
      for (const line of lines) {
        // Most rows belong to titles we skipped, so check that before splitting the line
        const cast = casts.get(line.slice(0, line.indexOf('\t')));
        if (!cast) continue;
        const [, , actorId = '', category] = line.split('\t');
        if (category !== 'actor' && category !== 'actress') continue;
        cast.add(actorId);
        wanted.add(actorId);
      }
    }

    const known = new Set<string>();
    async function* actors(): AsyncGenerator<Actor> {
      for await (const lines of read(rawDir, 'name.basics')) {
        for (const line of lines) {
          const id = line.slice(0, line.indexOf('\t'));
          if (!wanted.has(id)) continue;
          const [, name, birthYear] = line.split('\t');
          known.add(id);
          yield actorRow.parse({ id, name, birthYear });
        }
      }
    }
    const actorCount = await writeActors(dir, actors());

    function* roles() {
      for (const [movieId, cast] of casts) {
        for (const actorId of cast) {
          // Neptune rejects relationships to missing nodes, and IMDb lists a few unknown people
          if (known.has(actorId)) yield { actorId, movieId };
        }
      }
    }
    const roleCount = await writeRoles(dir, roles());

    return { movies: movieCount, actors: actorCount, roles: roleCount };
  });
}
