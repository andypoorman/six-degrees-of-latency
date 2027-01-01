import { expect, test } from 'vitest';
import { loaderRequest, loadState } from './protocol.ts';

test.each([
  ['LOAD_NOT_STARTED', 'running'],
  ['LOAD_IN_PROGRESS', 'running'],
  ['LOAD_COMPLETED', 'done'],
  ['LOAD_FAILED', 'failed'],
  ['LOAD_SOMETHING_NEW', 'failed'],
])('%s means %s', (status, expected) => {
  expect(loadState(status)).toBe(expected);
});

test.each([
  {},
  { action: 'start' },
  { action: 'start', graph: '../elsewhere' },
  { action: 'status', loadId: '' },
])('rejects %j', (request) => {
  expect(loaderRequest.safeParse(request).success).toBe(false);
});
