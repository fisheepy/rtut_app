import { DateTime } from 'luxon';
import { ObjectId } from 'mongodb';

const EFFECTIVE_DATED_FIELDS = new Set([
  'Job Title', 'Location', 'Home Department', 'Supervisor First Name', 'Supervisor Last Name', 'Position Status',
]);
const clean = value => value == null ? '' : String(value).trim();
const todayEastern = () => DateTime.now().setZone('America/New_York').toISODate();

export const effectiveDatedChanges = changes => (Array.isArray(changes) ? changes : []).filter(change => EFFECTIVE_DATED_FIELDS.has(change.field));

export async function recordEffectiveEmployeeChanges(db, { employeeId, changes, effectiveDate, createdBy, positionDisposition = null }) {
  const datedChanges = effectiveDatedChanges(changes);
  if (!datedChanges.length) return { scheduled: false, fields: [] };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean(effectiveDate))) throw new Error('An Effective Date is required for job, location, department, supervisor, or employment-status changes.');
  const scheduled = clean(effectiveDate) > todayEastern();
  const document = {
    employeeId: clean(employeeId),
    effectiveDate: clean(effectiveDate),
    status: scheduled ? 'Scheduled' : 'Applied',
    changes: datedChanges,
    positionDisposition,
    createdAt: new Date(),
    createdBy: clean(createdBy).toLowerCase(),
    appliedAt: scheduled ? null : new Date(),
  };
  const result = await db.collection('employee_effective_changes').insertOne(document);
  return { scheduled, fields: datedChanges.map(change => change.field), recordId: String(result.insertedId) };
}

export async function applyDueEmployeeChanges(db, asOf = todayEastern()) {
  const collection = db.collection('employee_effective_changes');
  const records = await collection.find({ status: 'Scheduled', effectiveDate: { $lte: asOf } }).sort({ effectiveDate: 1, createdAt: 1 }).toArray();
  let applied = 0;
  for (const record of records) {
    const update = Object.fromEntries((record.changes || []).map(change => [change.field, change.to == null ? '' : change.to]));
    if (!Object.keys(update).length) continue;
    const employeeId = ObjectId.isValid(record.employeeId) ? new ObjectId(record.employeeId) : record.employeeId;
    const result = await db.collection('employees').updateOne({ _id: employeeId }, { $set: { ...update, 'Last Effective Change Applied At': new Date() } });
    if (!result.matchedCount) continue;
    await collection.updateOne({ _id: record._id, status: 'Scheduled' }, { $set: { status: 'Applied', appliedAt: new Date() } });
    if (/^leave$/i.test(clean(update['Position Status']))) {
      await db.collection('employee_hr_leave').updateOne(
        { employeeId: record.employeeId, active: true },
        { $set: { active: true, employeeStatus: 'Leave', lastStatusChangedAt: new Date(), lastStatusChangedBy: 'system-effective-date' }, $setOnInsert: { employeeId: record.employeeId, leaveStartedAt: new Date(`${record.effectiveDate}T12:00:00Z`), createdAt: new Date(), createdBy: record.createdBy || 'system-effective-date' } },
        { upsert: true },
      );
    } else if (/^active$/i.test(clean(update['Position Status']))) {
      await db.collection('employee_hr_leave').updateMany({ employeeId: record.employeeId, active: true }, { $set: { employeeStatus: 'Active', returnedAt: new Date(`${record.effectiveDate}T12:00:00Z`), returnedBy: 'system-effective-date', lastStatusChangedAt: new Date() } });
    }
    applied += 1;
  }
  return { reviewed: records.length, applied };
}
