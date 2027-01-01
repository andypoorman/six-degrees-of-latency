import { execFile } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { z } from 'zod';
import { graphPrefix, loadState, type LoaderRequest, startResponse, statusResponse } from '../loader/protocol.ts';

const run = promisify(execFile);

/** Uploads a built graph and waits for Neptune to load it. Uses the AWS CLI for credentials. */
export async function loadGraph(graph: string, dir: string, profile?: string) {
  await access(dir).catch(() => {
    throw new Error(`${dir} doesn't exist. Run data:build or data:fixture first.`);
  });

  const aws = async (...args: string[]) => {
    const { stdout } = await run('aws', [...args, ...(profile ? ['--profile', profile] : [])], {
      env: { ...process.env, AWS_PAGER: '' },
      maxBuffer: 64 * 1024 * 1024,
    });
    return stdout.trim();
  };

  const output = async (stack: string, key: string) => {
    const query = `Stacks[0].Outputs[?OutputKey=='${key}'].OutputValue`;
    const value = await aws('cloudformation', 'describe-stacks', '--stack-name', stack, '--query', query, '--output', 'text');
    if (!value) throw new Error(`${stack} has no ${key} output. Is it deployed and up to date?`);
    return value;
  };

  const bucket = await output('SixDegreesData', 'BucketName');
  const functionName = await output('SixDegreesStateless', 'LoaderFunctionName');

  const invoke = async <T extends z.ZodType>(request: LoaderRequest, schema: T) => {
    const temp = await mkdtemp(join(tmpdir(), 'six-degrees-'));
    try {
      const file = join(temp, 'response.json');
      const metadata = JSON.parse(
        await aws('lambda', 'invoke', '--function-name', functionName, '--cli-binary-format', 'raw-in-base64-out', '--payload', JSON.stringify(request), '--output', 'json', file),
      );
      const response = await readFile(file, 'utf8');
      if (metadata.FunctionError) throw new Error(`Loader Lambda failed: ${response}`);
      return schema.parse(JSON.parse(response));
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  };

  const destination = `s3://${bucket}/${graphPrefix(graph)}`;
  console.log(`Uploading to ${destination}`);
  await aws('s3', 'sync', dir, destination, '--delete', '--only-show-errors', '--exclude', '.*');

  const { loadId } = await invoke({ action: 'start', graph }, startResponse);
  console.log(`Started load ${loadId}`);

  for (;;) {
    const payload = await invoke({ action: 'status', loadId }, statusResponse);
    const { status, totalRecords = 0, totalTimeSpent = 0 } = payload.overallStatus;
    console.log(`${status}: ${totalRecords} records, ${totalTimeSpent}s`);
    const state = loadState(status);
    if (state === 'done') return;
    if (state === 'failed') throw new Error(`Load failed:\n${JSON.stringify(payload, null, 2)}`);
    await sleep(5_000);
  }
}
