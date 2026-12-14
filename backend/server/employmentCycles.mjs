import { randomUUID } from 'node:crypto';

const clean = value => value == null ? '' : String(value).trim();
const dateOnly = value => value instanceof Date ? value.toISOString().slice(0, 10) : clean(value).slice(0, 10);

export function employmentSnapshot(employee = {}) {
  return {
    firstName: clean(employee['First Name']),
    lastName: clean(employee['Last Name']),
    hireDate: dateOnly(employee['Hire Date']),
    terminationDate: dateOnly(employee['Termination Date']),
    terminationType: clean(employee['Termination Type']),
    positionStatus: clean(employee['Position Status']),
    jobTitle: clean(employee['Job Title']),
    homeDepartment: clean(employee['Home Department'] || employee.Department),
    location: clean(employee.Location),
    supervisorFirstName: clean(employee['Supervisor First Name']),
    supervisorLastName: clean(employee['Supervisor Last Name']),
    workerCategory: clean(employee['Worker Category']),
    payCategory: clean(employee['Pay Category']),
  };
}
export function buildEmploymentCycle({ employeeId, cycleNumber, employee, hireDate, status = 'Active', endDate = '', endType = '', reason = '', now = new Date() }) {
  return {
    _id: randomUUID(),
    employeeId: clean(employeeId),
    cycleNumber,
    hireDate: dateOnly(hireDate || employee?.['Hire Date']),
    endDate: dateOnly(endDate),
    endType: clean(endType),
    status,
    reason: clean(reason),
    startingSnapshot: employmentSnapshot(employee),
    createdAt: now,
    updatedAt: now,
  };
}

export function buildTerminationEvent({ employeeId, employmentCycleId, employee, terminationDate, terminationType, directReportCount = 0, replacementManager = null, preEmploymentCancellation = false, positionDisposition = null, now = new Date() }) {
  return {
    _id: randomUUID(),
    eventId: randomUUID(),
    employeeId: clean(employeeId),
    employmentCycleId: clean(employmentCycleId),
    hireDate: dateOnly(employee?.['Hire Date']),
    terminationDate: dateOnly(terminationDate),
    terminationType: clean(terminationType),
    employeeSnapshot: employmentSnapshot(employee),
    directReportCount: Number(directReportCount) || 0,
    replacementManagerEmployeeId: replacementManager?._id ? clean(replacementManager._id) : '',
    replacementManagerName: replacementManager ? [clean(replacementManager['First Name']), clean(replacementManager['Last Name'])].filter(Boolean).join(' ') : '',
    preEmploymentCancellation: Boolean(preEmploymentCancellation),
    positionDisposition,
    recordedAt: now,
  };
}

export async function ensureCurrentEmploymentCycle(db, employee, { session } = {}) {
  const employeeId = clean(employee?._id);
  if (!employeeId) throw new Error('Employee ID is required to create employment history.');
  const cycles = db.collection('employee_employment_cycles');
  const options = session ? { session } : {};
  const currentId = clean(employee['Current Employment Cycle ID']);
  if (currentId) {
    const current = await cycles.findOne({ _id: currentId, employeeId }, options);
    if (current) return current;
  }
  const latest = await cycles.find({ employeeId }, options).sort({ cycleNumber: -1 }).limit(1).next();
  if (latest) {
    await db.collection('employees').updateOne({ _id: employee._id }, { $set: { 'Current Employment Cycle ID': latest._id } }, options);
    return latest;
  }
  const terminationDate = dateOnly(employee['Termination Date']);
  const cycle = buildEmploymentCycle({
    employeeId,
    cycleNumber: (latest?.cycleNumber || 0) + 1,
    employee,
    status: terminationDate ? (employee['Pre-Employment Cancellation'] ? 'Cancelled Before Start' : 'Terminated') : 'Active',
    endDate: terminationDate,
    endType: employee['Termination Type'],
    reason: latest ? 'Recovered missing current employment cycle' : 'Initial employment cycle backfill',
  });
  await cycles.insertOne(cycle, options);
  await db.collection('employees').updateOne({ _id: employee._id }, { $set: { 'Current Employment Cycle ID': cycle._id } }, options);
  return cycle;
}

export async function createNextEmploymentCycle(db, employeeId, employee, { hireDate, reason, session } = {}) {
  const cycles = db.collection('employee_employment_cycles');
  const options = session ? { session } : {};
  const latest = await cycles.find({ employeeId: clean(employeeId) }, options).sort({ cycleNumber: -1 }).limit(1).next();
  const cycle = buildEmploymentCycle({ employeeId, cycleNumber: (latest?.cycleNumber || 0) + 1, employee, hireDate, reason });
  await cycles.insertOne(cycle, options);
  return cycle;
}

export async function backfillEmploymentHistory(db) {
  const employees = await db.collection('employees').find({}).toArray();
  const events = db.collection('employee_termination_events');
  await db.collection('employee_employment_cycles').createIndex({ employeeId: 1, cycleNumber: 1 }, { unique: true });
  await events.createIndex({ employeeId: 1, employmentCycleId: 1, terminationDate: 1 }, { unique: true });
  let cyclesCreated = 0;
  let terminationEventsCreated = 0;
  for (const employee of employees) {
    const hadCycle = Boolean(clean(employee['Current Employment Cycle ID']));
    const cycle = await ensureCurrentEmploymentCycle(db, employee);
    if (!hadCycle) cyclesCreated += 1;
    const terminationDate = dateOnly(employee['Termination Date']);
    if (!terminationDate) continue;
    const terminationEvent = buildTerminationEvent({
      employeeId: employee._id,
      employmentCycleId: cycle._id,
      employee,
      terminationDate,
      terminationType: clean(employee['Termination Type']) || 'Not Recorded',
      directReportCount: Number(employee['Termination Reassigned Direct Reports'] || 0),
      preEmploymentCancellation: employee['Pre-Employment Cancellation'] === true,
    });
    const result = await events.updateOne(
      { employeeId: clean(employee._id), employmentCycleId: cycle._id, terminationDate },
      { $setOnInsert: terminationEvent },
      { upsert: true },
    );
    if (result.upsertedCount) terminationEventsCreated += 1;
  }
  return { employeesReviewed: employees.length, cyclesCreated, terminationEventsCreated };
}

