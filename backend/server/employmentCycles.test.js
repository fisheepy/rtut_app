const test = require('node:test');
const assert = require('node:assert/strict');

test('employment cycles keep separate first-hire and rehire periods', async () => {
  const { buildEmploymentCycle } = await import('./employmentCycles.mjs');
  const employee = { 'First Name': 'Nate', 'Last Name': 'Woods', 'Hire Date': '2024-04-15', 'Job Title': 'Technician' };
  const first = buildEmploymentCycle({ employeeId: 'employee-1', cycleNumber: 1, employee, status: 'Terminated', endDate: '2026-02-06', endType: 'Voluntary' });
  const rehire = buildEmploymentCycle({ employeeId: 'employee-1', cycleNumber: 2, employee: { ...employee, 'Hire Date': '2026-10-26' }, hireDate: '2026-10-26', reason: 'Company App rehire' });
  assert.equal(first.hireDate, '2024-04-15');
  assert.equal(first.endDate, '2026-02-06');
  assert.equal(rehire.hireDate, '2026-10-26');
  assert.equal(rehire.status, 'Active');
  assert.notEqual(first._id, rehire._id);
});

test('termination events retain the cycle and event-time employee details', async () => {
  const { buildTerminationEvent } = await import('./employmentCycles.mjs');
  const event = buildTerminationEvent({
    employeeId: 'employee-1', employmentCycleId: 'cycle-2', terminationDate: '2027-03-01', terminationType: 'Voluntary',
    employee: { 'First Name': 'Example', 'Last Name': 'Employee', 'Hire Date': '2026-10-26', 'Job Title': 'Service Advisor', Location: 'Dearborn' },
  });
  assert.equal(event.employmentCycleId, 'cycle-2');
  assert.equal(event.employeeSnapshot.jobTitle, 'Service Advisor');
  assert.equal(event.employeeSnapshot.location, 'Dearborn');
  assert.equal(event.terminationDate, '2027-03-01');
});
