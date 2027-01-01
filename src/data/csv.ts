import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export interface Actor {
  id: string;
  name: string;
  birthYear?: number | undefined;
}

export interface Movie {
  id: string;
  title: string;
  year?: number | undefined;
}

export interface Role {
  actorId: string;
  movieId: string;
}

type Rows<T> = Iterable<T> | AsyncIterable<T>;
type Value = string | number | undefined;

const field = (value: Value) => {
  if (value === undefined) return '';
  return typeof value === 'number' ? String(value) : `"${value.replaceAll('"', '""')}"`;
};

async function writeCsv<T>(path: string, header: string, rows: Rows<T>, toRow: (row: T) => Value[]) {
  let count = 0;
  async function* chunks() {
    let buffer = `${header}\n`;
    for await (const row of rows) {
      count += 1;
      buffer += `${toRow(row).map(field).join(',')}\n`;
      if (buffer.length > 65_536) {
        yield buffer;
        buffer = '';
      }
    }
    yield buffer;
  }
  await pipeline(Readable.from(chunks()), createWriteStream(path));
  return count;
}

/** Writers for the CSV format Neptune's bulk loader calls "opencypher". */
export const writeMovies = (dir: string, rows: Rows<Movie>) =>
  writeCsv(join(dir, 'movies.csv'), ':ID,:LABEL,title:String,year:Int', rows, (movie) => [
    movie.id,
    'Movie',
    movie.title,
    movie.year,
  ]);

export const writeActors = (dir: string, rows: Rows<Actor>) =>
  writeCsv(join(dir, 'actors.csv'), ':ID,:LABEL,name:String,birthYear:Int', rows, (actor) => [
    actor.id,
    'Actor',
    actor.name,
    actor.birthYear,
  ]);

// Predictable IDs, so loading the same data twice doesn't duplicate relationships
export const writeRoles = (dir: string, rows: Rows<Role>) =>
  writeCsv(join(dir, 'acted-in.csv'), ':ID,:START_ID,:END_ID,:TYPE', rows, (role) => [
    `${role.actorId}-${role.movieId}`,
    role.actorId,
    role.movieId,
    'ACTED_IN',
  ]);

/** Fills a temporary folder and swaps it in at the end, so a failed run never leaves half a graph. */
export async function replaceDirectory<T>(dir: string, write: (tempDir: string) => Promise<T>) {
  const tempDir = `${dir}.partial`;
  await rm(tempDir, { recursive: true, force: true });
  await mkdir(tempDir, { recursive: true });
  const result = await write(tempDir);
  await rm(dir, { recursive: true, force: true });
  await rename(tempDir, dir);
  return result;
}
