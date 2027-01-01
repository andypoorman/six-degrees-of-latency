import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { writeFixture } from './fixture.ts';
import { loadGraph } from './load.ts';

const usage = `Usage:
  npm run data:fixture                               Write the small test graph to data/graph/fixture
  npm run data:load -- <graph> [--profile sandbox]   Upload a graph to S3 and load it into Neptune`;

const dataDir = join(import.meta.dirname, '../../data');
const graphDir = (name: string) => join(dataDir, 'graph', name);

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    profile: { type: 'string' },
  },
});

const args = z
  .discriminatedUnion('command', [
    z.object({ command: z.literal('fixture') }),
    z.object({
      command: z.literal('load'),
      graph: z.string().regex(/^[\w-]+$/),
      profile: z.string().optional(),
    }),
  ])
  .safeParse({ ...values, command: positionals[0], graph: positionals[1] });

if (!args.success) {
  console.error(`${z.prettifyError(args.error)}\n\n${usage}`);
  process.exit(1);
}

switch (args.data.command) {
  case 'fixture':
    console.log(await writeFixture(graphDir('fixture')));
    break;
  case 'load':
    await loadGraph(args.data.graph, graphDir(args.data.graph), args.data.profile);
    break;
}
