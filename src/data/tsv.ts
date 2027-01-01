import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream';
import { createGunzip } from 'node:zlib';

/** Streams a gzipped file as batches of lines: per-line iteration is far too slow for IMDb. */
export async function* readLines(path: string): AsyncGenerator<string[]> {
  // pipeline forwards read errors to the gunzip stream, where the loop below throws them
  const text = pipeline(createReadStream(path), createGunzip(), () => {}).setEncoding('utf8');
  let rest = '';
  for await (const chunk of text) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop() ?? '';
    yield lines;
  }
  if (rest) yield [rest];
}

/** Like readLines, but checks the header and leaves it out. */
export async function* readTsv(path: string, columns: readonly string[]) {
  let header: string | undefined;
  for await (const lines of readLines(path)) {
    if (header === undefined && lines.length > 0) {
      header = lines.shift();
      if (header !== columns.join('\t')) {
        throw new Error(`${path} has unexpected columns, IMDb may have changed its format: ${header}`);
      }
    }
    yield lines;
  }
  if (header === undefined) throw new Error(`${path} is empty`);
}
