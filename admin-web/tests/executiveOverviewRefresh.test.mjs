import test from 'node:test';
import assert from 'node:assert/strict';
import { startRefresh } from '../src/shared/executiveOverviewRefresh.ts';

const midnight = Date.parse('2027-01-01T05:00:00Z');
test('Eastern midnight, hidden tab and simultaneous resume events', async () => {
  let time = midnight - 1, calls = 0, visible = true;
  const c = startRefresh(async () => { calls++; return true; }, () => time, () => visible);
  await c.refresh(true);
  await c.refresh();
  assert.equal(calls, 1);
  visible = false;
  time++;
  await c.refresh();
  assert.equal(calls, 1);
  visible = true;
  await Promise.all([c.refresh(false, true), c.refresh(), c.refresh(false, true)]);
  assert.equal(calls, 2);
  time += 300000;
  await c.refresh();
  assert.equal(calls, 2);
  await c.refresh(false, true);
  assert.equal(calls, 3);
  time += 900000;
  await c.refresh();
  assert.equal(calls, 4);
});

test('midnight during request and settings changes coalesce; logout aborts', async () => {
  let time = midnight - 1, calls = 0, finish, signal;
  const c = startRefresh(s => {
    signal = s;
    calls++;
    return new Promise(resolve => { finish = resolve; });
  }, () => time, () => true);
  const first = c.refresh(true);
  time++;
  await c.refresh();
  await c.refresh(true);
  await c.refresh(true);
  assert.equal(calls, 1);
  finish(true);
  await first;
  assert.equal(calls, 2);
  c.stop();
  assert.ok(signal.aborted);
  finish(true);
  await c.refresh(true);
  assert.equal(calls, 2);
});

test('retry after one minute', async () => {
  let time = midnight, calls = 0;
  const c = startRefresh(async () => ++calls > 1, () => time, () => true);
  await c.refresh(true);
  time += 59999;
  await c.refresh(false, true);
  assert.equal(calls, 1);
  time++;
  await c.refresh();
  assert.equal(calls, 2);
});
