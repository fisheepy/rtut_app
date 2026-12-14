const test = require('node:test');
const assert = require('node:assert/strict');

test('effective-date history includes organizational fields but not phone or email', async () => {
  const { effectiveDatedChanges } = await import('./effectiveEmployeeChanges.mjs');
  const changes = effectiveDatedChanges([
    { field: 'Job Title', from: 'Advisor', to: 'Manager' },
    { field: 'Supervisor First Name', from: 'Alex', to: 'Jordan' },
    { field: 'Phone', from: '111', to: '222' },
    { field: 'Email', from: 'old@example.com', to: 'new@example.com' },
  ]);
  assert.deepEqual(changes.map(change => change.field), ['Job Title', 'Supervisor First Name']);
});

test('termination position disposition remains separate from direct-report reassignment', async () => {
  const { buildTerminationEvent } = await import('./employmentCycles.mjs');
  const event = buildTerminationEvent({
    employeeId: 'employee-1', employmentCycleId: 'cycle-1', terminationDate: '2027-02-01', terminationType: 'Voluntary',
    employee: { 'First Name': 'Manager', 'Last Name': 'Example', 'Hire Date': '2020-01-01' },
    directReportCount: 4,
    replacementManager: { _id: 'supervisor-2', 'First Name': 'Interim', 'Last Name': 'Leader' },
    positionDisposition: { type: 'recruiting_open', replacementEmployeeId: '', replacementEffectiveDate: '' },
  });
  assert.equal(event.replacementManagerName, 'Interim Leader');
  assert.equal(event.positionDisposition.type, 'recruiting_open');
  assert.equal(event.positionDisposition.replacementEmployeeId, '');
});
