const express = require('express');
const crypto = require('crypto');
const ExcelJS = require('exceljs');
const { ensureNovemberSalaryEmploymentChanges } = require('./novemberSalaryBackfill');
const { MongoClient, ObjectId, ServerApiVersion } = require('mongodb');
const { isAllowedFolderUrl } = require('../training/folderLink');
const { clean, commentAudit, DEFAULT_FILE_TRACKER_FIELDS, employeeView, terminationEmployeeView, fileTrackerComplete, fourMonthReviewDate, payrollChangeRequestChanged, sanitizeFileTracker, sanitizeTrackerCatalogField, validDate } = require('./data');
const { findExistingEmployeeFolderUrl, saveCurrentEmployeeFolderUrl } = require('./folderInheritance');
const { easternDateKey, injuryDataReviewRecords, injuryDateKey, isOpenInjury, monthlyInjuries } = require('../executive/injuryReporting');

function createHrPlatformRouter({ uri, databaseName, requireHrToolsSession }) {
  const router = express.Router();
  const createClient = () => new MongoClient(uri, {
    serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
  });
  const finalReviewerEmail = 'myu@royaltrailersales.com';

  async function getTrackerCatalog(db, includeInactive = false, collectionName = 'hr_file_tracker_fields') {
    const collection = db.collection(collectionName);
    const stored = await collection.find({ deleted: { $ne: true } }).sort({ order: 1, label: 1 }).toArray();
    if (stored.length) return stored.map(({ _id, ...field }) => field).filter(field => includeInactive || field.active);
    if (await collection.countDocuments({}) > 0) return [];
    return DEFAULT_FILE_TRACKER_FIELDS.filter(field => includeInactive || field.active);
  }

  async function ensureTrackerCatalog(db, collectionName = 'hr_file_tracker_fields') {
    const collection = db.collection(collectionName);
    if (await collection.countDocuments({}) === 0) await collection.insertMany(DEFAULT_FILE_TRACKER_FIELDS);
    return collection;
  }

  function trackerForCatalog(existing = {}, catalog = []) {
    const responses = {};
    catalog.forEach(field => {
      const response = clean(existing.responses?.[field.id]);
      responses[field.id] = field.options.includes(response) ? response : '';
    });
    return { ...existing, fieldsSnapshot: catalog, responses };
  }

  function trackerCatalogMatches(existing = {}, catalog = []) {
    const normalized = fields => (Array.isArray(fields) ? fields : []).map(field => ({ id: clean(field.id), label: clean(field.label), options: Array.isArray(field.options) ? field.options.map(clean) : [], active: field.active !== false }));
    return JSON.stringify(normalized(existing.fieldsSnapshot)) === JSON.stringify(normalized(catalog));
  }

  async function syncOpenNewHireTrackers(db) {
    const catalog = await getTrackerCatalog(db);
    const records = (await db.collection('employee_hr_platform').find({ 'fileTracker.finalLockedAt': { $in: [null, ''] } }).toArray()).filter(record => !trackerCatalogMatches(record.fileTracker, catalog));
    if (!records.length) return;
    await db.collection('employee_hr_platform').bulkWrite(records.map(record => ({ updateOne: { filter: { _id: record._id }, update: { $set: { fileTracker: { ...trackerForCatalog(record.fileTracker, catalog), confirmationDate: '', submittedAt: null, submittedBy: null, finalLockedAt: null, finalLockedBy: null } } } } })));
  }

  async function restoreNewHireCatalogFromSnapshots(db) {
    const migrationId = 'isolate-new-hire-catalog-from-termination-v2';
    const migrations = db.collection('hr_platform_migrations');
    if (await migrations.findOne({ id: migrationId })) return;
    await migrations.createIndex({ id: 1 }, { unique: true });
    try {
      await migrations.insertOne({ id: migrationId, status: 'running', startedAt: new Date() });
    } catch (error) {
      if (error?.code === 11000) return;
      throw error;
    }
    const catalog = db.collection('hr_file_tracker_fields');
    const current = await catalog.find({ deleted: { $ne: true } }).toArray();
    const terminationOnly = current.filter(field => /move\s+files?.*termination/i.test(clean(field.label)));
    if (terminationOnly.length) {
      await db.collection('hr_file_tracker_fields_history').insertOne({ migrationId, fields: current, archivedAt: new Date(), reason: 'Archived before removing Termination-only items from the New Hire catalog' });
      await catalog.updateMany({ id: { $in: terminationOnly.map(field => field.id) } }, { $set: { deleted: true, deletedAt: new Date(), deletedBy: 'system-isolation-repair' } });
      await syncOpenNewHireTrackers(db);
    }
    await migrations.updateOne({ id: migrationId }, { $set: { status: 'complete', completedAt: new Date(), removedTerminationOnlyFields: terminationOnly.map(field => field.label) } });
  }

  // Run the authorized one-time repair at application startup so it does not
  // depend on an administrator having an active browser session.
  void (async () => {
    const client = createClient();
    try {
      await client.connect();
      await restoreNewHireCatalogFromSnapshots(client.db(databaseName));
    } catch (error) {
      console.error('Unable to restore the New Hire File Tracker catalog:', error);
    } finally {
      await client.close();
    }
  })();

  router.use(requireHrToolsSession);

  router.get('/new-hires', async (_req, res) => {
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      await restoreNewHireCatalogFromSnapshots(db);
      await syncOpenNewHireTrackers(db);
      const employees = await db.collection('employees').find({
        $and: [
          { 'HR Platform New Hire At': { $exists: true, $ne: null } },
          { 'Account Active': { $not: /^inactive$/i } },
          { 'Position Status': { $not: /^(inactive|terminated)$/i } },
          { $or: [{ 'Termination Date': { $exists: false } }, { 'Termination Date': '' }, { 'Termination Date': null }] },
        ],
      }).toArray();
      const ids = employees.map(employee => String(employee._id));
      const records = ids.length
        ? await db.collection('employee_hr_platform').find({ employeeId: { $in: ids } }).toArray()
        : [];
      const catalog = await getTrackerCatalog(db);
      const employeeById = new Map(employees.map(employee => [String(employee._id), employee]));
      for (let index = 0; index < records.length; index += 1) {
        const record = records[index];
        const employee = employeeById.get(String(record.employeeId));
        const reactivationDate = employee?.['Reactivation Date'] ? new Date(employee['Reactivation Date']) : null;
        const lockedAtValue = record.fileTracker?.finalLockedAt || record.fileTracker?.confirmedAt;
        const lockedAt = lockedAtValue ? new Date(lockedAtValue) : null;
        if (reactivationDate && lockedAt && !Number.isNaN(reactivationDate.getTime()) && !Number.isNaN(lockedAt.getTime()) && lockedAt < reactivationDate) {
          const { _id: originalRecordId, ...historicalRecord } = record;
          await db.collection('employee_hr_platform_history').updateOne(
            { originalRecordId, reactivationDate },
            { $setOnInsert: { ...historicalRecord, originalRecordId, employeeSnapshot: employee, archivedAt: new Date(), archiveReason: 'Legacy onboarding cycle separated after employee reactivation', reactivationDate } },
            { upsert: true },
          );
          const inheritedEmployeeFolderUrl = await findExistingEmployeeFolderUrl(db, record.employeeId);
          const freshRecord = { employeeId: String(record.employeeId), employeeFolderUrl: inheritedEmployeeFolderUrl, onboardingCycleStartedAt: reactivationDate, fileTracker: { fieldsSnapshot: catalog, responses: {}, handbookVersion: '', comments: '' } };
          await db.collection('employee_hr_platform').replaceOne({ _id: originalRecordId }, freshRecord);
          records[index] = freshRecord;
        }
      }
      const recordsWithoutSnapshot = records.filter(record => !record.fileTracker?.fieldsSnapshot);
      const existingIds = new Set(records.map(record => String(record.employeeId)));
      const missingEmployeeIds = ids.filter(id => !existingIds.has(id));
      const inheritedLinks = new Map(await Promise.all(missingEmployeeIds.map(async employeeId => [employeeId, await findExistingEmployeeFolderUrl(db, employeeId)])));
      const snapshotOperations = [
        ...recordsWithoutSnapshot.map(record => ({
          updateOne: {
            filter: { _id: record._id },
            update: { $set: { 'fileTracker.fieldsSnapshot': catalog } },
          },
        })),
        ...missingEmployeeIds.map(employeeId => ({
          updateOne: {
            filter: { employeeId },
            update: { $setOnInsert: { employeeId, employeeFolderUrl: inheritedLinks.get(employeeId) || '', fileTracker: { fieldsSnapshot: catalog, responses: {}, handbookVersion: '', comments: '' } } },
            upsert: true,
          },
        })),
      ];
      if (snapshotOperations.length) await db.collection('employee_hr_platform').bulkWrite(snapshotOperations);
      recordsWithoutSnapshot.forEach(record => { record.fileTracker = { ...(record.fileTracker || {}), fieldsSnapshot: catalog }; });
      missingEmployeeIds.forEach(employeeId => records.push({ employeeId, employeeFolderUrl: inheritedLinks.get(employeeId) || '', fileTracker: { fieldsSnapshot: catalog, responses: {}, handbookVersion: '', comments: '' } }));
      const byId = new Map(records.map(record => [String(record.employeeId), record]));
      return res.json(employees.map(employee => employeeView(employee, byId.get(String(employee._id))))
        .sort((left, right) => left.name.localeCompare(right.name)));
    } catch (error) {
      console.error('Unable to load HR Platform new hires:', error);
      return res.status(500).json({ error: 'New Hire records could not be loaded.' });
    } finally {
      await client.close();
    }
  });

  function styleReportSheet(sheet) {
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    sheet.autoFilter = { from: 'A1', to: sheet.getRow(1).getCell(sheet.columnCount).address };
    sheet.getRow(1).eachCell(cell => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
      cell.alignment = { vertical: 'middle' };
    });
    sheet.getRow(1).height = 24;
  }

  async function sendWorkbook(res, workbook, fileName) {
    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(Buffer.from(buffer));
  }

  function monthlyReportPeriod(value) {
    const selected = clean(value);
    const fallback = new Date().toISOString().slice(0, 7);
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(selected) ? selected : fallback;
    const [year, monthNumber] = month.split('-').map(Number);
    const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    return { month, from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` };
  }

  function reportDate(value) {
    if (!value) return '';
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
    const raw = clean(value);
    const iso = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    if (iso) return iso[1];
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString().slice(0, 10);
  }

  function employeeName(employee = {}) {
    return [clean(employee['First Name']), clean(employee['Last Name'])].filter(Boolean).join(' ') || clean(employee.Name);
  }

  function isCurrentEmployee(employee = {}) {
    const positionStatus = clean(employee['Position Status']).toLowerCase();
    const accountStatus = clean(employee['Account Active']).toLowerCase();
    return !['inactive', 'terminated'].includes(positionStatus)
      && accountStatus !== 'inactive'
      && !reportDate(employee['Termination Date']);
  }

  function isPreEmploymentCancellation(employee = {}) {
    const name = employeeName(employee).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const hireDate = reportDate(employee['Hire Date'] || employee['First Day']);
    const terminationDate = reportDate(employee['Termination Date']);
    return employee['Pre-Employment Cancellation'] === true
      || ['robert brooks', 'robert brooke'].includes(name)
      || Boolean(hireDate && terminationDate && terminationDate < hireDate);
  }

  function styleMonthlyHeader(row, color = 'FF0F766E') {
    row.eachCell(cell => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
      cell.alignment = { vertical: 'middle' };
    });
    row.height = 24;
  }

  router.get('/reports/monthly-summary.xlsx', async (req, res) => {
    const period = monthlyReportPeriod(req.query.month);
    if (clean(req.query.month) && period.month !== clean(req.query.month)) return res.status(400).json({ error: 'Select a valid report month.' });
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const [employees, newHireRecords, terminationRecords, changeRecords, leaveRecords, injuryRecords] = await Promise.all([
        db.collection('employees').find({}).toArray(),
        db.collection('employee_hr_platform').find({}).toArray(),
        db.collection('employee_hr_termination').find({}).toArray(),
        db.collection('employee_hr_employment_change').find({}).toArray(),
        db.collection('employee_hr_leave').find({}).toArray(),
        db.collection('work_injury_cases').find({}).toArray(),
      ]);
      const employeeById = new Map(employees.map(employee => [String(employee._id), employee]));
      const inPeriod = value => {
        const date = reportDate(value);
        return date && date >= period.from && date <= period.to;
      };
      const currentEmployees = employees.filter(isCurrentEmployee);
      const locationCounts = [...currentEmployees.reduce((counts, employee) => {
        const location = clean(employee.Location) || 'Not Assigned';
        counts.set(location, (counts.get(location) || 0) + 1);
        return counts;
      }, new Map()).entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));

      const newHires = employees.filter(employee => !isPreEmploymentCancellation(employee) && inPeriod(employee['Hire Date'] || employee['First Day'])).map(employee => {
        const record = newHireRecords.find(item => clean(item.employeeId) === String(employee._id)) || {};
        return { employee: employeeName(employee), date: reportDate(employee['Hire Date']), location: clean(employee.Location), department: clean(employee['Home Department']), jobTitle: clean(employee['Job Title']), status: clean(employee['Position Status']), detail: record.fileTracker?.finalLockedAt ? 'File Tracker Final Reviewed' : record.fileTracker?.submittedAt ? 'Final Review Needed' : 'Onboarding In Progress' };
      });
      const terminations = employees.filter(employee => !isPreEmploymentCancellation(employee) && inPeriod(employee['Termination Date'])).map(employee => {
        const record = terminationRecords.find(item => clean(item.employeeId) === String(employee._id)) || {};
        return { employee: employeeName(employee), date: reportDate(employee['Termination Date']), location: clean(employee.Location), department: clean(employee['Home Department']), jobTitle: clean(employee['Job Title']), status: clean(employee['Termination Type']) || 'Not Recorded', detail: record.fileTracker?.finalLockedAt ? 'File Tracker Final Reviewed' : 'Termination Follow-up In Progress' };
      });
      const employmentChanges = changeRecords.filter(record => inPeriod(record.effectiveDate)).map(record => ({ employee: clean(record.employeeName), date: reportDate(record.effectiveDate), location: clean(employeeById.get(clean(record.employeeId))?.Location), department: clean(employeeById.get(clean(record.employeeId))?.['Home Department']), jobTitle: clean(employeeById.get(clean(record.employeeId))?.['Job Title']), status: clean(record.reason), detail: employmentChangeSummary(record) }));
      const leaves = leaveRecords.filter(record => {
        const startDate = reportDate(record.leaveStartedAt || record.createdAt);
        const endDate = reportDate(record.actualReturnDate || record.closedAt);
        return startDate && startDate <= period.to && (!endDate || endDate >= period.from);
      }).map(record => {
        const employee = employeeById.get(clean(record.employeeId)) || record.employeeSnapshot || {};
        const startDate = record.leaveStartedAt || record.createdAt;
        const endDate = reportDate(record.actualReturnDate || record.closedAt);
        const terminationDate = reportDate(employee['Termination Date']);
        const dataReview = terminationDate && !endDate
          ? `Data Review Needed: employee was terminated on ${terminationDate}, but the Medical Leave ending date is missing. Enter an ending date or close the case.`
          : terminationDate && endDate && terminationDate < endDate
            ? `Data Review Needed: Termination Date ${terminationDate} is earlier than the Medical Leave ending date ${endDate}. Please verify both dates.`
            : '';
        const baseStatus = endDate && inPeriod(endDate)
          ? 'Ended This Month'
          : inPeriod(startDate)
            ? 'Open - Started This Month'
            : 'Open - Ongoing from Prior Month';
        const status = dataReview ? `Data Review Needed — ${baseStatus}` : baseStatus;
        const details = [];
        if (clean(record.anticipatedReturnDate)) details.push(`Anticipated return: ${clean(record.anticipatedReturnDate)}`);
        if (reportDate(record.actualReturnDate)) details.push(`Return to work: ${reportDate(record.actualReturnDate)}`);
        else if (record.closedAt) details.push(`Case closed: ${reportDate(record.closedAt)}`);
        if (dataReview) details.push(dataReview);
        return { employee: employeeName(employee), date: reportDate(startDate), location: clean(employee.Location), department: clean(employee['Home Department']), jobTitle: clean(employee['Job Title']), status, detail: details.join(' | ') };
      });
      const reportAsOf = period.to < easternDateKey() ? period.to : easternDateKey();
      const injuries = monthlyInjuries(injuryRecords, period.month, reportAsOf).map(record => ({
        employee: clean(record.employeeName),
        date: injuryDateKey(record),
        location: clean(record.location),
        department: clean(record.department),
        jobTitle: clean(record.jobTitle),
        status: isOpenInjury(record) ? (inPeriod(injuryDateKey(record)) ? 'Open - Started This Month' : 'Open - Ongoing from Prior Month') : 'Closed',
        detail: clean(record.injuryDescription),
      }));
      const injuryReviewRecords = period.month >= '2027-01' && period.month <= easternDateKey().slice(0, 7)
        ? injuryDataReviewRecords(injuryRecords, reportAsOf)
        : [];
      injuryReviewRecords.forEach(record => {
        injuries.push({
          employee: clean(record.employeeName),
          date: injuryDateKey(record) || 'Not Recorded',
          location: clean(record.location),
          department: clean(record.department),
          jobTitle: clean(record.jobTitle),
          status: 'Data Review Needed',
          detail: 'Verify the Injury Date, record creation date, and closure date before this case is included in official reporting.',
        });
      });

      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'Royal Truck & Utility Trailer HR Platform';
      workbook.created = new Date();
      const summary = workbook.addWorksheet('Monthly Summary', { views: [{ state: 'frozen', ySplit: 7 }] });
      summary.properties.defaultRowHeight = 20;
      summary.columns = [{ width: 34 }, { width: 22 }, { width: 3 }, { width: 34 }, { width: 22 }];
      summary.mergeCells('A1:E1'); summary.getCell('A1').value = 'Monthly HR & Safety Summary'; summary.getCell('A1').font = { bold: true, size: 16, color: { argb: 'FF0F172A' } };
      summary.mergeCells('A2:E2'); summary.getCell('A2').value = `Report Month: ${period.month}  |  Generated: ${new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })}`; summary.getCell('A2').font = { italic: true, color: { argb: 'FF475569' } };
      summary.getCell('A4').value = 'Current Employee Headcount'; summary.getCell('B4').value = currentEmployees.length;
      summary.getCell('A4').font = { bold: true, color: { argb: 'FFFFFFFF' } }; summary.getCell('B4').font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
      ['A4', 'B4'].forEach(address => { summary.getCell(address).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } }; });
      summary.getCell('A7').value = 'Current Headcount by Location'; summary.getCell('B7').value = 'Employees';
      summary.getCell('D7').value = `${period.month} Activity Summary`; summary.getCell('E7').value = 'Employees / Cases';
      styleMonthlyHeader(summary.getRow(7), 'FF0F766E');
      const activityCounts = [['New Hires', newHires.length], ['Terminations', terminations.length], ['Employment Changes', employmentChanges.length], ['Medical Leave (Month + Ongoing)', leaves.length], ['Injuries (Month + Ongoing)', injuries.length]];
      const summaryRows = Math.max(locationCounts.length, activityCounts.length);
      for (let index = 0; index < summaryRows; index += 1) {
        if (locationCounts[index]) { summary.getCell(8 + index, 1).value = locationCounts[index][0]; summary.getCell(8 + index, 2).value = locationCounts[index][1]; }
        if (activityCounts[index]) { summary.getCell(8 + index, 4).value = activityCounts[index][0]; summary.getCell(8 + index, 5).value = activityCounts[index][1]; }
      }
      summary.getColumn(2).numFmt = '0'; summary.getColumn(5).numFmt = '0';

      const addDetailSheet = (name, rows, dateHeader, color) => {
        const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
        sheet.columns = [
          { header: 'Employee', key: 'employee', width: 28 }, { header: dateHeader, key: 'date', width: 17 },
          { header: 'Location', key: 'location', width: 20 }, { header: 'Department', key: 'department', width: 24 },
          { header: 'Job Title', key: 'jobTitle', width: 30 }, { header: 'Status / Reason', key: 'status', width: 28 },
          { header: 'Summary', key: 'detail', width: 58 },
        ];
        if (rows.length) rows.sort((left, right) => left.date.localeCompare(right.date) || left.employee.localeCompare(right.employee)).forEach(row => sheet.addRow(row));
        else sheet.addRow({ employee: `No ${name.toLowerCase()} records for ${period.month}.` });
        styleMonthlyHeader(sheet.getRow(1), color);
        sheet.autoFilter = { from: 'A1', to: 'G1' };
        sheet.getColumn('status').alignment = { wrapText: true, vertical: 'top' };
        sheet.getColumn('detail').alignment = { wrapText: true, vertical: 'top' };
      };
      addDetailSheet('New Hires', newHires, 'Hire Date', 'FF047857');
      addDetailSheet('Terminations', terminations, 'Termination Date', 'FFBE123C');
      addDetailSheet('Employment Changes', employmentChanges, 'Effective Date', 'FF2563EB');
      addDetailSheet('Medical Leave', leaves, 'Leave Start Date', 'FF7C3AED');
      addDetailSheet('Injuries', injuries, 'Injury Date', 'FFC2410C');
      return await sendWorkbook(res, workbook, `Monthly_HR_Safety_Summary_${period.month}.xlsx`);
    } catch (error) {
      console.error('Unable to create monthly HR and Safety summary:', error);
      return res.status(500).json({ error: 'The monthly HR and Safety summary could not be created.' });
    } finally { await client.close(); }
  });

  function newHireReportFilter(req) {
    const employeeName = clean(req.query.employeeName).toLowerCase();
    const hireDateFrom = clean(req.query.hireDateFrom);
    const hireDateTo = clean(req.query.hireDateTo);
    const error = (hireDateFrom && !validDate(hireDateFrom)) || (hireDateTo && !validDate(hireDateTo)) || (hireDateFrom && hireDateTo && hireDateFrom > hireDateTo)
      ? 'Select a valid Hire Date From and To.'
      : '';
    const matches = employee => {
      const firstName = clean(employee?.['First Name']);
      const lastName = clean(employee?.['Last Name']);
      const searchableName = `${firstName} ${lastName} ${lastName}, ${firstName}`.toLowerCase();
      const hireDate = clean(employee?.['Hire Date']).slice(0, 10);
      if (employeeName && !searchableName.includes(employeeName)) return false;
      if (hireDateFrom && hireDate < hireDateFrom) return false;
      if (hireDateTo && hireDate > hireDateTo) return false;
      return true;
    };
    return { error, matches };
  }

  router.get('/new-hires/reports/file-tracker.xlsx', async (req, res) => {
    const reportFilter = newHireReportFilter(req);
    if (reportFilter.error) return res.status(400).json({ error: reportFilter.error });
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const employees = await db.collection('employees').find({ 'HR Platform New Hire At': { $exists: true, $ne: null } }).toArray();
      const ids = employees.map(employee => String(employee._id));
      const records = ids.length ? await db.collection('employee_hr_platform').find({ employeeId: { $in: ids } }).toArray() : [];
      const historicalRecords = ids.length ? await db.collection('employee_hr_platform_history').find({ employeeId: { $in: ids } }).toArray() : [];
      const byId = new Map(records.map(record => [String(record.employeeId), record]));
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('File Tracker History');
      sheet.columns = [
        { header: 'Employee', key: 'employee', width: 26 }, { header: 'Onboarding Cycle', key: 'cycle', width: 20 }, { header: 'Hire Date', key: 'hireDate', width: 14 },
        { header: 'Employment Status', key: 'employmentStatus', width: 20 }, { header: 'Termination Date', key: 'terminationDate', width: 18 },
        { header: 'Checklist Item', key: 'item', width: 34 }, { header: 'File Status', key: 'status', width: 22 },
        { header: 'Tracker Stage', key: 'stage', width: 24 }, { header: 'Comments', key: 'comments', width: 48 },
        { header: 'Comment By', key: 'commentsBy', width: 30 }, { header: 'Comment Updated At', key: 'commentsUpdatedAt', width: 22 },
        { header: 'Confirmation Date', key: 'confirmationDate', width: 18 }, { header: 'Admin Confirmed By', key: 'submittedBy', width: 30 },
        { header: 'Final Locked By', key: 'lockedBy', width: 30 }, { header: 'Final Locked At', key: 'lockedAt', width: 22 },
      ];
      const appendTrackerRows = (employee, record, cycle) => {
        const tracker = record.fileTracker || {};
        const locked = tracker.finalLockedAt || tracker.confirmedAt;
        const stage = locked ? 'Locked' : tracker.submittedAt ? 'Confirmed for Review' : 'Draft';
        const fields = tracker.fieldsSnapshot || [];
        const base = {
          employee: [clean(employee['Last Name']), clean(employee['First Name'])].filter(Boolean).join(', '),
          cycle, hireDate: clean(employee['Hire Date']), employmentStatus: clean(employee['Position Status']), terminationDate: clean(employee['Termination Date']), stage, comments: clean(tracker.comments),
          commentsBy: clean(tracker.commentsBy), commentsUpdatedAt: tracker.commentsUpdatedAt || '',
          confirmationDate: clean(tracker.confirmationDate), submittedBy: clean(tracker.submittedBy),
          lockedBy: clean(tracker.finalLockedBy || tracker.confirmedBy), lockedAt: tracker.finalLockedAt || tracker.confirmedAt || '',
        };
        if (fields.length) fields.forEach(field => sheet.addRow({ ...base, item: clean(field.label), status: clean(tracker.responses?.[field.id]) || 'Missing' }));
        else sheet.addRow({ ...base, item: 'No checklist snapshot', status: 'Missing' });
      };
      employees.filter(reportFilter.matches).sort((a, b) => clean(a['Last Name']).localeCompare(clean(b['Last Name']))).forEach(employee => {
        appendTrackerRows(employee, byId.get(String(employee._id)) || {}, 'Current');
      });
      historicalRecords.filter(record => reportFilter.matches(record.employeeSnapshot || {})).forEach(record => appendTrackerRows(record.employeeSnapshot || {}, record, 'Archived Rehire Cycle'));
      styleReportSheet(sheet);
      return await sendWorkbook(res, workbook, `New_Hire_File_Tracker_History_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (error) {
      console.error('Unable to create File Tracker report:', error);
      return res.status(500).json({ error: 'The File Tracker history report could not be created.' });
    } finally {
      await client.close();
    }
  });

  router.get('/new-hires/reports/action-items.xlsx', async (req, res) => {
    const reportFilter = newHireReportFilter(req);
    if (reportFilter.error) return res.status(400).json({ error: reportFilter.error });
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const employees = await db.collection('employees').find({
        $and: [
          { 'HR Platform New Hire At': { $exists: true, $ne: null } },
          { 'Account Active': { $not: /^inactive$/i } }, { 'Position Status': { $not: /^(inactive|terminated)$/i } },
          { $or: [{ 'Termination Date': { $exists: false } }, { 'Termination Date': '' }, { 'Termination Date': null }] },
        ],
      }).toArray();
      const workflowEmployees = employees.filter(employee => !isPreEmploymentCancellation(employee));
      const ids = workflowEmployees.map(employee => String(employee._id));
      const records = ids.length ? await db.collection('employee_hr_platform').find({ employeeId: { $in: ids } }).toArray() : [];
      const byId = new Map(records.map(record => [String(record.employeeId), record]));
      const rows = [];
      employees.filter(reportFilter.matches).forEach(employee => {
        const record = byId.get(String(employee._id)) || {};
        const employeeName = [clean(employee['Last Name']), clean(employee['First Name'])].filter(Boolean).join(', ');
        const base = { employee: employeeName, hireDate: clean(employee['Hire Date']), department: clean(employee['Home Department']), location: clean(employee.Location) };
        if (record.firstPayrollDate && !record.payrollFinalReviewedAt) rows.push({ ...base, action: 'First Payroll', actionDate: record.firstPayrollDate, status: record.payrollCheckedAt ? 'Admin Checked - Final Review Needed' : 'Admin Action Needed', reason: '' });
        if (record.payRateChangePending && record.payrollChangeDate) rows.push({ ...base, action: 'Payroll Change', actionDate: record.payrollChangeDate, status: record.payrollChangeCheckedAt ? 'Admin Checked - Final Review Needed' : 'Admin Action Needed', reason: clean(record.payrollChangeReason) });
        if (record.insuranceEffectiveDate && !record.insuranceCheckedAt) rows.push({ ...base, action: 'Insurance', actionDate: record.insuranceEffectiveDate, status: 'Action Needed', reason: '' });
        if (record.retirementEffectiveDate && !record.retirementCheckedAt) rows.push({ ...base, action: '401(k)', actionDate: record.retirementEffectiveDate, status: 'Action Needed', reason: '' });
        const referralComplete = record.referralPerformanceStatus === 'not-approved' || (record.referralPerformanceStatus === 'approved' && record.referralBonusPaidAt);
        if (record.referralProgramStatus === 'employee-referral' && record.referralReviewDueDate && !referralComplete) rows.push({ ...base, action: 'Employee Referral Review', actionDate: record.referralReviewDueDate, status: record.referralPerformanceStatus === 'approved' ? 'Bonus Payment Needed' : 'Four-Month Performance Review Needed', reason: `Referred by ${clean(record.referredByEmployee)}${record.referralNotes ? ` — ${clean(record.referralNotes)}` : ''}` });
      });
      rows.sort((a, b) => clean(a.actionDate).localeCompare(clean(b.actionDate)) || a.employee.localeCompare(b.employee));
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Current and Future Actions');
      sheet.columns = [
        { header: 'Action Date', key: 'actionDate', width: 16 }, { header: 'Action Type', key: 'action', width: 20 },
        { header: 'Employee', key: 'employee', width: 28 }, { header: 'Status', key: 'status', width: 34 },
        { header: 'Reason / Notes', key: 'reason', width: 42 }, { header: 'Hire Date', key: 'hireDate', width: 14 },
        { header: 'Department', key: 'department', width: 24 }, { header: 'Location', key: 'location', width: 20 },
      ];
      rows.forEach(row => sheet.addRow(row));
      styleReportSheet(sheet);
      return await sendWorkbook(res, workbook, `HR_Current_and_Future_Actions_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (error) {
      console.error('Unable to create HR action report:', error);
      return res.status(500).json({ error: 'The current and future action report could not be created.' });
    } finally {
      await client.close();
    }
  });

  router.get('/new-hires/reports/completed-actions.xlsx', async (req, res) => {
    const reportFilter = newHireReportFilter(req);
    if (reportFilter.error) return res.status(400).json({ error: reportFilter.error });
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const employees = await db.collection('employees').find({ 'HR Platform New Hire At': { $exists: true, $ne: null } }).toArray();
      const ids = employees.map(employee => String(employee._id));
      const records = ids.length ? await db.collection('employee_hr_platform').find({ employeeId: { $in: ids } }).toArray() : [];
      const historicalRecords = ids.length ? await db.collection('employee_hr_platform_history').find({ employeeId: { $in: ids } }).toArray() : [];
      const byId = new Map(records.map(record => [String(record.employeeId), record]));
      const completedRowsFor = (employee, record, cycle) => {
        const base = {
          employee: [clean(employee['Last Name']), clean(employee['First Name'])].filter(Boolean).join(', '),
          cycle, hireDate: clean(employee['Hire Date']), employmentStatus: clean(employee['Position Status']), terminationDate: clean(employee['Termination Date']), department: clean(employee['Home Department']), location: clean(employee.Location),
        };
        const completed = [];
        if (record.firstPayrollDate && record.payrollFinalReviewedAt) completed.push({ ...base, actionDate: clean(record.firstPayrollDate), actionType: 'First Payroll', status: 'Completed', adminCheckedBy: clean(record.payrollCheckedBy), finalReviewedBy: clean(record.payrollFinalReviewedBy), reason: '' });
        if (record.payrollChangeDate && record.payrollChangeFinalReviewedAt) completed.push({ ...base, actionDate: clean(record.payrollChangeDate), actionType: 'Payroll Change', status: 'Completed', adminCheckedBy: clean(record.payrollChangeCheckedBy), finalReviewedBy: clean(record.payrollChangeFinalReviewedBy), reason: clean(record.payrollChangeReason) });
        if (record.insuranceEffectiveDate && record.insuranceCheckedAt) completed.push({ ...base, actionDate: clean(record.insuranceEffectiveDate), actionType: 'Insurance', status: 'Action Taken', adminCheckedBy: clean(record.insuranceCheckedBy), finalReviewedBy: '', reason: '' });
        if (record.retirementEffectiveDate && record.retirementCheckedAt) completed.push({ ...base, actionDate: clean(record.retirementEffectiveDate), actionType: '401(k)', status: 'Action Taken', adminCheckedBy: clean(record.retirementCheckedBy), finalReviewedBy: '', reason: '' });
        if (record.referralProgramStatus === 'employee-referral' && record.referralPerformanceStatus === 'not-approved' && record.referralPerformanceReviewedAt) completed.push({ ...base, actionDate: clean(record.referralPerformanceReviewedAt), actionType: 'Employee Referral', status: 'Performance Not Approved', adminCheckedBy: '', finalReviewedBy: '', reason: `Referred by ${clean(record.referredByEmployee)}${record.referralNotes ? ` — ${clean(record.referralNotes)}` : ''}` });
        if (record.referralProgramStatus === 'employee-referral' && record.referralPerformanceStatus === 'approved' && record.referralBonusPaidAt) completed.push({ ...base, actionDate: clean(record.referralBonusPaidAt), actionType: 'Employee Referral', status: 'Bonus Paid', adminCheckedBy: '', finalReviewedBy: '', reason: `Referred by ${clean(record.referredByEmployee)}; performance reviewed ${clean(record.referralPerformanceReviewedAt)}${record.referralNotes ? ` — ${clean(record.referralNotes)}` : ''}` });
        return completed;
      };
      const rows = [
        ...employees.filter(reportFilter.matches).flatMap(employee => completedRowsFor(employee, byId.get(String(employee._id)) || {}, 'Current')),
        ...historicalRecords.filter(record => reportFilter.matches(record.employeeSnapshot || {})).flatMap(record => completedRowsFor(record.employeeSnapshot || {}, record, 'Archived Rehire Cycle')),
      ].sort((a, b) => a.employee.localeCompare(b.employee) || a.actionDate.localeCompare(b.actionDate) || a.actionType.localeCompare(b.actionType));
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Completed Employee Actions');
      sheet.columns = [
        { header: 'Employee', key: 'employee', width: 28 }, { header: 'Onboarding Cycle', key: 'cycle', width: 20 }, { header: 'Action Type', key: 'actionType', width: 20 },
        { header: 'Action / Effective Date', key: 'actionDate', width: 22 }, { header: 'Status', key: 'status', width: 18 },
        { header: 'Admin Checked By', key: 'adminCheckedBy', width: 30 }, { header: 'Final Reviewed By', key: 'finalReviewedBy', width: 30 },
        { header: 'Reason / Notes', key: 'reason', width: 38 }, { header: 'Hire Date', key: 'hireDate', width: 14 },
        { header: 'Employment Status', key: 'employmentStatus', width: 20 }, { header: 'Termination Date', key: 'terminationDate', width: 18 },
        { header: 'Department', key: 'department', width: 24 }, { header: 'Location', key: 'location', width: 20 },
      ];
      rows.forEach(row => sheet.addRow(row));
      styleReportSheet(sheet);
      return await sendWorkbook(res, workbook, `HR_Completed_Employee_Actions_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (error) {
      console.error('Unable to create completed HR action report:', error);
      return res.status(500).json({ error: 'The completed employee action report could not be created.' });
    } finally {
      await client.close();
    }
  });

  router.put('/new-hires/:employeeId', async (req, res) => {
    const employeeId = req.params.employeeId;
    const employeeFolderUrl = clean(req.body?.employeeFolderUrl);
    const payRateType = clean(req.body?.payRateType);
    const payRate = clean(req.body?.payRate);
    const payRateChangePending = req.body?.payRateChangePending === true;
    const payrollChangeDate = clean(req.body?.payrollChangeDate);
    const payrollChangeReason = clean(req.body?.payrollChangeReason);
    const firstPayrollDate = clean(req.body?.firstPayrollDate);
    const insuranceEffectiveDate = clean(req.body?.insuranceEffectiveDate);
    const insuranceNotApplicable = req.body?.insuranceNotApplicable === true;
    const retirementEffectiveDate = clean(req.body?.retirementEffectiveDate);
    const retirementNotApplicable = req.body?.retirementNotApplicable === true;
    const referralProgramStatus = clean(req.body?.referralProgramStatus);
    const referredByEmployee = clean(req.body?.referredByEmployee);
    const referralPerformanceStatus = clean(req.body?.referralPerformanceStatus);
    const referralPerformanceReviewedAt = clean(req.body?.referralPerformanceReviewedAt);
    const referralBonusPaidAt = clean(req.body?.referralBonusPaidAt);
    const referralNotes = clean(req.body?.referralNotes);

    if (!ObjectId.isValid(employeeId)) return res.status(400).json({ error: 'Invalid employee.' });
    if (employeeFolderUrl && !isAllowedFolderUrl(employeeFolderUrl)) {
      return res.status(400).json({ error: 'Please enter a valid Royal Truck SharePoint employee folder link.' });
    }
    if (payRateType && !['Hourly Rate', 'Annual Salary'].includes(payRateType)) {
      return res.status(400).json({ error: 'Select Hourly Rate or Annual Salary before entering a Pay Rate.' });
    }
    if (payRate && !/^\d+(\.\d{1,2})?$/.test(payRate)) {
      return res.status(400).json({ error: 'Please enter a valid Pay Rate with no more than two decimal places.' });
    }
    if (payRateChangePending && (!validDate(payrollChangeDate) || !payrollChangeDate || !payrollChangeReason)) {
      return res.status(400).json({ error: 'Pending to Change requires a Payroll Change Date and reason.' });
    }
    if (![firstPayrollDate, insuranceEffectiveDate, retirementEffectiveDate].every(validDate)) {
      return res.status(400).json({ error: 'Please enter valid dates.' });
    }
    if (!['not-referred', 'employee-referral'].includes(referralProgramStatus)) return res.status(400).json({ error: 'Select whether this employee was referred by a current employee.' });
    if (referralProgramStatus === 'employee-referral' && !referredByEmployee) return res.status(400).json({ error: 'Enter the employee who referred this candidate.' });
    if (!['pending', 'approved', 'not-approved'].includes(referralPerformanceStatus) && referralProgramStatus === 'employee-referral') return res.status(400).json({ error: 'Select a valid referral performance review status.' });
    if (![referralPerformanceReviewedAt, referralBonusPaidAt].every(validDate)) return res.status(400).json({ error: 'Please enter valid Referral Program dates.' });
    if (referralProgramStatus === 'employee-referral' && referralPerformanceStatus !== 'pending' && !referralPerformanceReviewedAt) return res.status(400).json({ error: 'Performance Review Date is required after a referral decision.' });
    if (referralBonusPaidAt && referralPerformanceStatus !== 'approved') return res.status(400).json({ error: 'A Referral Bonus Paid Date can only be entered after performance is approved.' });

    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const employee = await db.collection('employees').findOne({ _id: new ObjectId(employeeId) });
      if (!employee) return res.status(404).json({ error: 'Employee not found.' });
      const hireDate = clean(employee['Hire Date'] || employee['First Day']);
      const referralReviewDueDate = referralProgramStatus === 'employee-referral' ? fourMonthReviewDate(hireDate) : '';
      const values = {
        employeeFolderUrl, payRateType: payRate ? payRateType : '', payRate, firstPayrollDate,
        insuranceEffectiveDate: insuranceNotApplicable ? '' : insuranceEffectiveDate, insuranceNotApplicable,
        retirementEffectiveDate: retirementNotApplicable ? '' : retirementEffectiveDate, retirementNotApplicable,
        payRateChangePending, payrollChangeDate: payRateChangePending ? payrollChangeDate : '',
        payrollChangeReason: payRateChangePending ? payrollChangeReason : '',
        referralProgramStatus,
        referredByEmployee: referralProgramStatus === 'employee-referral' ? referredByEmployee : '',
        referralReviewDueDate,
        referralPerformanceStatus: referralProgramStatus === 'employee-referral' ? referralPerformanceStatus : '',
        referralPerformanceReviewedAt: referralProgramStatus === 'employee-referral' && referralPerformanceStatus !== 'pending' ? referralPerformanceReviewedAt : '',
        referralBonusPaidAt: referralProgramStatus === 'employee-referral' && referralPerformanceStatus === 'approved' ? referralBonusPaidAt : '',
        referralNotes: referralProgramStatus === 'employee-referral' ? referralNotes : '',
      };
      const existingRecord = await db.collection('employee_hr_platform').findOne({ employeeId });
      const dateCorrection = Boolean(existingRecord && (
        clean(existingRecord.firstPayrollDate) !== firstPayrollDate ||
        clean(existingRecord.insuranceEffectiveDate) !== values.insuranceEffectiveDate ||
        (existingRecord.insuranceNotApplicable === true) !== insuranceNotApplicable ||
        clean(existingRecord.retirementEffectiveDate) !== values.retirementEffectiveDate ||
        (existingRecord.retirementNotApplicable === true) !== retirementNotApplicable
      ));
      if (!dateCorrection) {
        if (!payRateType || !payRate) return res.status(400).json({ error: 'Pay Type and Pay Rate are required.' });
        if (!firstPayrollDate) return res.status(400).json({ error: 'First Payroll Date is required.' });
        if ((!insuranceNotApplicable && !insuranceEffectiveDate) || (insuranceNotApplicable && insuranceEffectiveDate)) return res.status(400).json({ error: 'Insurance must have an Effective Date or be marked Not Applicable.' });
        if ((!retirementNotApplicable && !retirementEffectiveDate) || (retirementNotApplicable && retirementEffectiveDate)) return res.status(400).json({ error: '401(k) must have an Effective Date or be marked Not Applicable.' });
      } else if ((!insuranceNotApplicable && !insuranceEffectiveDate && (clean(existingRecord.insuranceEffectiveDate) !== values.insuranceEffectiveDate || (existingRecord.insuranceNotApplicable === true) !== insuranceNotApplicable)) || (insuranceNotApplicable && insuranceEffectiveDate)) {
        return res.status(400).json({ error: 'Insurance must have an Effective Date or be marked Not Applicable.' });
      } else if ((!retirementNotApplicable && !retirementEffectiveDate && (clean(existingRecord.retirementEffectiveDate) !== values.retirementEffectiveDate || (existingRecord.retirementNotApplicable === true) !== retirementNotApplicable)) || (retirementNotApplicable && retirementEffectiveDate)) {
        return res.status(400).json({ error: '401(k) must have an Effective Date or be marked Not Applicable.' });
      }
      const changeRequestChanged = payrollChangeRequestChanged(existingRecord || {}, payRateChangePending, payrollChangeDate, payrollChangeReason);
      const unsetReviewFields = {};
      const resetResponse = {};
      const resetReasons = [];
      const addResetFields = (fields) => fields.forEach(field => {
        unsetReviewFields[field] = '';
        resetResponse[field] = field.endsWith('At') ? null : '';
      });
      if (existingRecord && clean(existingRecord.firstPayrollDate) !== firstPayrollDate) {
        resetReasons.push('First Payroll Date changed');
        addResetFields(['payrollCheckedAt', 'payrollCheckedBy', 'payrollFinalReviewedAt', 'payrollFinalReviewedBy']);
      }
      if (existingRecord && (clean(existingRecord.insuranceEffectiveDate) !== values.insuranceEffectiveDate || (existingRecord.insuranceNotApplicable === true) !== insuranceNotApplicable)) {
        resetReasons.push('Insurance applicability or Effective Date changed');
        addResetFields(['insuranceCheckedAt', 'insuranceCheckedBy']);
      }
      if (existingRecord && (clean(existingRecord.retirementEffectiveDate) !== values.retirementEffectiveDate || (existingRecord.retirementNotApplicable === true) !== retirementNotApplicable)) {
        resetReasons.push('401(k) applicability or Effective Date changed');
        addResetFields(['retirementCheckedAt', 'retirementCheckedBy']);
      }
      if (changeRequestChanged) {
        resetReasons.push('Payroll Change request changed');
        addResetFields(['payrollChangeCheckedAt', 'payrollChangeCheckedBy', 'payrollChangeFinalReviewedAt', 'payrollChangeFinalReviewedBy']);
      }
      const reviewReset = Object.keys(unsetReviewFields).length ? { $unset: unsetReviewFields } : {};
      const reviewResetAudit = resetReasons.length ? { $push: { reviewResetHistory: {
        resetAt: new Date(), resetBy: req.adminSession?.email || null, reasons: resetReasons,
        previousReviewValues: Object.fromEntries(Object.keys(unsetReviewFields).map(field => [field, existingRecord?.[field] || null])),
      } } } : {};
      await db.collection('employee_hr_platform').updateOne(
        { employeeId },
        { $set: { ...values, updatedAt: new Date(), updatedBy: req.adminSession?.email || null }, ...reviewReset, ...reviewResetAudit },
        { upsert: true },
      );
      await saveCurrentEmployeeFolderUrl(db, employeeId, employeeFolderUrl, 'new-hire', req.adminSession?.email);
      return res.json({ ...values, ...resetResponse });
    } catch (error) {
      console.error('Unable to save HR Platform new hire:', error);
      return res.status(500).json({ error: 'New Hire record could not be saved.' });
    } finally {
      await client.close();
    }
  });

  router.get('/file-tracker-fields', async (req, res) => {
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      await restoreNewHireCatalogFromSnapshots(db);
      const fields = await getTrackerCatalog(db, req.query.includeInactive === 'true');
      return res.json({ fields });
    } catch (error) {
      console.error('Unable to load File Tracker fields:', error);
      return res.status(500).json({ error: 'File Tracker settings could not be loaded.' });
    } finally { await client.close(); }
  });

  router.post('/file-tracker-fields', async (req, res) => {
    const client = createClient();
    try {
      const result = sanitizeTrackerCatalogField({ ...req.body, id: crypto.randomUUID() });
      if (result.error) return res.status(400).json({ error: result.error });
      await client.connect();
      const db = client.db(databaseName);
      const collection = await ensureTrackerCatalog(db);
      result.field.order = await collection.countDocuments({});
      await collection.insertOne({ ...result.field, createdAt: new Date(), createdBy: req.adminSession?.email || null });
      await syncOpenNewHireTrackers(db);
      return res.status(201).json({ field: result.field });
    } catch (error) {
      console.error('Unable to add File Tracker field:', error);
      return res.status(500).json({ error: 'The checklist item could not be added.' });
    } finally { await client.close(); }
  });

  router.put('/file-tracker-fields/:fieldId', async (req, res) => {
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const collection = await ensureTrackerCatalog(db);
      const existing = await collection.findOne({ id: req.params.fieldId });
      if (!existing) return res.status(404).json({ error: 'Checklist item not found.' });
      const result = sanitizeTrackerCatalogField(req.body, existing);
      if (result.error) return res.status(400).json({ error: result.error });
      await collection.updateOne({ id: existing.id }, { $set: { ...result.field, updatedAt: new Date(), updatedBy: req.adminSession?.email || null } });
      await syncOpenNewHireTrackers(db);
      return res.json({ field: result.field });
    } catch (error) {
      console.error('Unable to update File Tracker field:', error);
      return res.status(500).json({ error: 'The checklist item could not be updated.' });
    } finally { await client.close(); }
  });

  router.delete('/file-tracker-fields/:fieldId', async (req, res) => {
    const client = createClient();
    try {
      await client.connect();
      const collection = client.db(databaseName).collection('hr_file_tracker_fields');
      const existing = await collection.findOne({ id: req.params.fieldId, deleted: { $ne: true } });
      if (!existing) return res.status(404).json({ error: 'Checklist item not found.' });
      await collection.updateOne(
        { id: existing.id },
        { $set: { deleted: true, deletedAt: new Date(), deletedBy: req.adminSession?.email || null } },
      );
      await syncOpenNewHireTrackers(client.db(databaseName));
      return res.json({ success: true, fieldId: existing.id });
    } catch (error) {
      console.error('Unable to delete File Tracker field:', error);
      return res.status(500).json({ error: 'The checklist item could not be deleted.' });
    } finally { await client.close(); }
  });

  router.put('/new-hires/:employeeId/file-tracker', async (req, res) => {
    const employeeId = req.params.employeeId;
    if (!ObjectId.isValid(employeeId)) return res.status(400).json({ error: 'Invalid employee.' });
    const action = clean(req.body?.action || 'save').toLowerCase();
    const confirmationDate = clean(req.body?.confirmationDate);

    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const collection = db.collection('employee_hr_platform');
      // Always reconcile an unlocked tracker with the current New Hire catalog.
      // This prevents a browser tab opened before a checklist deletion from
      // submitting an obsolete fieldsSnapshot and requiring removed items.
      await syncOpenNewHireTrackers(db);
      const existing = await collection.findOne({ employeeId });
      if (existing?.fileTracker?.finalLockedAt || existing?.fileTracker?.confirmedAt) {
        return res.status(409).json({ error: 'This File Tracker has been finally confirmed and can no longer be modified.' });
      }
      if (action === 'comment') {
        const comments = clean(req.body?.fileTracker?.comments);
        const commentFields = commentAudit(existing?.fileTracker || {}, comments, req.adminSession?.email || null);
        await collection.updateOne(
          { employeeId },
          { $set: { ...Object.fromEntries(Object.entries(commentFields).map(([key, value]) => [`fileTracker.${key}`, value])), updatedAt: new Date(), updatedBy: req.adminSession?.email || null } },
          { upsert: true },
        );
        return res.json({ fileTracker: { ...(existing?.fileTracker || {}), ...commentFields } });
      }
      if (action === 'lock') {
        if (clean(req.adminSession?.email).toLowerCase() !== finalReviewerEmail) return res.status(403).json({ error: 'Only the authorized upper-level manager can perform the final File Tracker lock.' });
        if (!existing?.fileTracker?.submittedAt) return res.status(400).json({ error: 'The File Tracker must be confirmed for review before final locking.' });
        const fileTracker = { ...existing.fileTracker, finalLockedAt: new Date(), finalLockedBy: finalReviewerEmail };
        await collection.updateOne({ employeeId }, { $set: { fileTracker, updatedAt: new Date(), updatedBy: finalReviewerEmail } });
        return res.json({ fileTracker });
      }
      const catalog = await getTrackerCatalog(db);
      const tracker = sanitizeFileTracker(req.body?.fileTracker, catalog);
      const commentFields = commentAudit(existing?.fileTracker || {}, tracker.comments, req.adminSession?.email || null);
      const submit = action === 'submit';
      if (submit && (!fileTrackerComplete(tracker, catalog) || !validDate(confirmationDate) || !confirmationDate)) {
        const missingItems = catalog.filter(field => !tracker.responses?.[field.id]).map(field => field.label);
        const handbookField = catalog.find(field => field.id === 'handbookSignoff' || /handbook.*sign.?off/i.test(clean(field.label)));
        const handbookResponse = clean(tracker.responses?.[handbookField?.id || 'handbookSignoff']);
        let message = 'Complete every checklist item before confirming for review.';
        if (missingItems.length) message = `Complete these checklist items: ${missingItems.join(', ')}.`;
        else if (/^yes\b/i.test(handbookResponse) && !clean(tracker.handbookVersion)) message = 'Enter the Handbook Version because Handbook Signoff is Yes.';
        else if (!confirmationDate || !validDate(confirmationDate)) message = 'Select a valid Confirmation Date before confirming for review.';
        return res.status(400).json({ error: message });
      }
      const fileTracker = {
        ...tracker,
        ...commentFields,
        fieldsSnapshot: catalog,
        confirmationDate: submit ? confirmationDate : '',
        submittedAt: submit ? new Date() : null,
        submittedBy: submit ? (req.adminSession?.email || null) : null,
        finalLockedAt: null,
        finalLockedBy: null,
      };
      await collection.updateOne(
        { employeeId },
        { $set: { fileTracker, updatedAt: new Date(), updatedBy: req.adminSession?.email || null } },
        { upsert: true },
      );
      return res.json({ fileTracker });
    } catch (error) {
      console.error('Unable to save HR Platform File Tracker:', error);
      return res.status(500).json({ error: 'The File Tracker could not be saved.' });
    } finally {
      await client.close();
    }
  });

  router.put('/new-hires/:employeeId/checks', async (req, res) => {
    const employeeId = req.params.employeeId;
    const action = clean(req.body?.action).toLowerCase();
    if (!ObjectId.isValid(employeeId)) return res.status(400).json({ error: 'Invalid employee.' });
    const fieldsByAction = {
      'payroll-check': ['payrollCheckedAt', 'payrollCheckedBy'],
      'payroll-final-review': ['payrollFinalReviewedAt', 'payrollFinalReviewedBy'],
      'insurance-check': ['insuranceCheckedAt', 'insuranceCheckedBy'],
      'retirement-check': ['retirementCheckedAt', 'retirementCheckedBy'],
      'payroll-final-review-undo': ['payrollFinalReviewedAt', 'payrollFinalReviewedBy'],
      'payroll-change-check': ['payrollChangeCheckedAt', 'payrollChangeCheckedBy'],
      'payroll-change-final-review': ['payrollChangeFinalReviewedAt', 'payrollChangeFinalReviewedBy'],
    };
    const fields = fieldsByAction[action];
    if (!fields) return res.status(400).json({ error: 'Invalid review action.' });
    const reviewerEmail = clean(req.adminSession?.email).toLowerCase();
    if (['payroll-final-review', 'payroll-final-review-undo', 'payroll-change-final-review'].includes(action) && reviewerEmail !== finalReviewerEmail) {
      return res.status(403).json({ error: 'Only the authorized upper-level manager can perform Payroll Final Review.' });
    }
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const collection = db.collection('employee_hr_platform');
      const existing = await collection.findOne({ employeeId });
      if (action === 'payroll-final-review-undo') {
        if (!existing?.payrollFinalReviewedAt) return res.status(409).json({ error: 'Payroll Final Review is not currently approved.' });
        await collection.updateOne(
          { employeeId },
          {
            $unset: { payrollFinalReviewedAt: '', payrollFinalReviewedBy: '' },
            $set: { payrollFinalReviewCorrectedAt: new Date(), payrollFinalReviewCorrectedBy: reviewerEmail, updatedAt: new Date(), updatedBy: reviewerEmail },
          },
        );
        return res.json({ payrollFinalReviewedAt: null, payrollFinalReviewedBy: '' });
      }
      if (action === 'payroll-final-review' && !existing?.payrollCheckedAt) {
        return res.status(400).json({ error: 'Payroll Check must be completed before Payroll Final Review.' });
      }
      if (action === 'payroll-change-check' && !existing?.payRateChangePending) {
        return res.status(400).json({ error: 'This employee does not have a pending Pay Rate change.' });
      }
      if (action === 'payroll-change-final-review' && (!existing?.payRateChangePending || !existing?.payrollChangeCheckedAt)) {
        return res.status(400).json({ error: 'Payroll Change Check must be completed before final review.' });
      }
      if (existing?.[fields[0]]) return res.status(409).json({ error: 'This review has already been completed.' });
      const values = { [fields[0]]: new Date(), [fields[1]]: reviewerEmail };
      if (action === 'payroll-change-final-review') values.payRateChangePending = false;
      await collection.updateOne({ employeeId }, { $set: { ...values, updatedAt: new Date(), updatedBy: reviewerEmail } }, { upsert: true });
      return res.json(values);
    } catch (error) {
      console.error('Unable to save HR Platform review check:', error);
      return res.status(500).json({ error: 'The review check could not be saved.' });
    } finally { await client.close(); }
  });

  router.get('/terminations', async (_req, res) => {
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      await syncOpenTerminationTrackers(db);
      const employees = await db.collection('employees').find({
        $or: [
          { 'Position Status': /^terminated$/i },
          { 'Termination Date': { $exists: true, $nin: ['', null] } },
        ],
      }).toArray();
      const workflowEmployees = employees.filter(employee => !isPreEmploymentCancellation(employee));
      const ids = workflowEmployees.map(employee => String(employee._id));
      const records = ids.length ? await db.collection('employee_hr_termination').find({ employeeId: { $in: ids } }).toArray() : [];
      const catalog = await getTerminationTrackerCatalog(db);
      const existingIds = new Set(records.map(record => String(record.employeeId)));
      const missingIds = ids.filter(id => !existingIds.has(id));
      if (missingIds.length) {
        const inheritedLinks = new Map(await Promise.all(missingIds.map(async employeeId => [employeeId, await findExistingEmployeeFolderUrl(db, employeeId)])));
        await db.collection('employee_hr_termination').bulkWrite(missingIds.map(employeeId => ({
          updateOne: { filter: { employeeId }, update: { $setOnInsert: { employeeId, employeeFolderUrl: inheritedLinks.get(employeeId) || '', createdAt: new Date(), fileTracker: { fieldsSnapshot: catalog, responses: {}, comments: '' } } }, upsert: true },
        })));
        missingIds.forEach(employeeId => records.push({ employeeId, employeeFolderUrl: inheritedLinks.get(employeeId) || '' }));
      }
      const byId = new Map(records.map(record => [String(record.employeeId), record]));
      return res.json(workflowEmployees.map(employee => terminationEmployeeView(employee, byId.get(String(employee._id))))
        .sort((left, right) => clean(right.terminationDate).localeCompare(clean(left.terminationDate)) || left.name.localeCompare(right.name)));
    } catch (error) {
      console.error('Unable to load HR Platform terminations:', error);
      return res.status(500).json({ error: 'Termination records could not be loaded.' });
    } finally { await client.close(); }
  });

  router.put('/terminations/:employeeId', async (req, res) => {
    const employeeId = req.params.employeeId;
    if (!ObjectId.isValid(employeeId)) return res.status(400).json({ error: 'Invalid employee.' });
    const values = {
      employeeFolderUrl: clean(req.body?.employeeFolderUrl),
      finalPayrollDate: clean(req.body?.finalPayrollDate),
      pendingIssues: req.body?.pendingIssues === true,
      pendingIssuesNotes: clean(req.body?.pendingIssuesNotes),
      payrollFollowThroughUntil: clean(req.body?.payrollFollowThroughUntil),
      insuranceParticipation: clean(req.body?.insuranceParticipation).toLowerCase(),
      insuranceEndingDate: clean(req.body?.insuranceEndingDate),
      retirementParticipation: clean(req.body?.retirementParticipation).toLowerCase(),
      retirementEndingDate: clean(req.body?.retirementEndingDate),
    };
    if (values.employeeFolderUrl && !/^https:\/\//i.test(values.employeeFolderUrl)) return res.status(400).json({ error: 'Employee Folder Link must be a secure https:// link when provided.' });
    const dates = [values.finalPayrollDate, values.payrollFollowThroughUntil, values.insuranceEndingDate, values.retirementEndingDate];
    if (dates.some(value => !validDate(value))) return res.status(400).json({ error: 'Dates must use YYYY-MM-DD format.' });
    if (!values.finalPayrollDate) return res.status(400).json({ error: 'Final Payroll Date is required.' });
    if (values.pendingIssues && (!values.payrollFollowThroughUntil || !values.pendingIssuesNotes)) return res.status(400).json({ error: 'Pending Issues require a follow-through date and notes.' });
    if (!['participated', 'not-participated'].includes(values.insuranceParticipation)) return res.status(400).json({ error: 'Select whether the employee participated in Insurance.' });
    if (values.insuranceParticipation === 'participated' && !values.insuranceEndingDate) return res.status(400).json({ error: 'Insurance Ending Date is required for participating employees.' });
    if (!['participated', 'not-participated'].includes(values.retirementParticipation)) return res.status(400).json({ error: 'Select whether the employee participated in 401(k).' });
    if (values.retirementParticipation === 'participated' && !values.retirementEndingDate) return res.status(400).json({ error: '401(k) Ending Date is required for participating employees.' });
    if (values.insuranceParticipation === 'not-participated') values.insuranceEndingDate = '';
    if (values.retirementParticipation === 'not-participated') values.retirementEndingDate = '';
    if (!values.pendingIssues) { values.pendingIssuesNotes = ''; values.payrollFollowThroughUntil = ''; }
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const collection = db.collection('employee_hr_termination');
      const existing = await collection.findOne({ employeeId }) || {};
      const unset = {};
      if (clean(existing.finalPayrollDate) !== values.finalPayrollDate) Object.assign(unset, { payrollCheckedAt: '', payrollCheckedBy: '', payrollFinalReviewedAt: '', payrollFinalReviewedBy: '' });
      if (existing.pendingIssues !== values.pendingIssues || clean(existing.pendingIssuesNotes) !== values.pendingIssuesNotes || clean(existing.payrollFollowThroughUntil) !== values.payrollFollowThroughUntil) Object.assign(unset, { followUpCheckedAt: '', followUpCheckedBy: '', followUpFinalReviewedAt: '', followUpFinalReviewedBy: '' });
      if (clean(existing.insuranceParticipation) !== values.insuranceParticipation || clean(existing.insuranceEndingDate) !== values.insuranceEndingDate) Object.assign(unset, { insuranceCobraCheckedAt: '', insuranceCobraCheckedBy: '' });
      if (clean(existing.retirementParticipation) !== values.retirementParticipation || clean(existing.retirementEndingDate) !== values.retirementEndingDate) Object.assign(unset, { retirementCheckedAt: '', retirementCheckedBy: '' });
      const update = { $set: { ...values, updatedAt: new Date(), updatedBy: clean(req.adminSession?.email).toLowerCase() } };
      if (Object.keys(unset).length) update.$unset = unset;
      await collection.updateOne({ employeeId }, update, { upsert: true });
      await saveCurrentEmployeeFolderUrl(db, employeeId, values.employeeFolderUrl, 'termination', req.adminSession?.email);
      return res.json({ ...values, reviewsReset: Object.keys(unset) });
    } catch (error) {
      console.error('Unable to save HR Platform termination:', error);
      return res.status(500).json({ error: 'Termination record could not be saved.' });
    } finally { await client.close(); }
  });

  router.put('/terminations/:employeeId/cobra', async (req, res) => {
    const employeeId = req.params.employeeId;
    if (!ObjectId.isValid(employeeId)) return res.status(400).json({ error: 'Invalid employee.' });
    const cobraStartDate = clean(req.body?.cobraStartDate);
    const cobraEndDate = clean(req.body?.cobraEndDate);
    if (!cobraStartDate || !validDate(cobraStartDate)) return res.status(400).json({ error: 'COBRA Start Date is required.' });
    if (!validDate(cobraEndDate)) return res.status(400).json({ error: 'COBRA End Date must use YYYY-MM-DD format.' });
    if (cobraEndDate && cobraEndDate < cobraStartDate) return res.status(400).json({ error: 'COBRA End Date cannot be before the Start Date.' });
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const employee = await db.collection('employees').findOne({ _id: new ObjectId(employeeId), $or: [{ 'Position Status': /^terminated$/i }, { 'Termination Date': { $exists: true, $nin: ['', null] } }] });
      if (!employee) return res.status(404).json({ error: 'Terminated employee not found.' });
      const reviewer = clean(req.adminSession?.email).toLowerCase();
      const existing = await db.collection('employee_hr_termination').findOne({ employeeId });
      if (existing?.cobraClosedAt) return res.status(409).json({ error: 'This COBRA record is closed and cannot be modified.' });
      const values = { cobraStartDate, cobraEndDate, cobraUpdatedAt: new Date(), cobraUpdatedBy: reviewer, updatedAt: new Date(), updatedBy: reviewer };
      await db.collection('employee_hr_termination').updateOne({ employeeId }, { $set: values, $unset: { cobraClosedAt: '', cobraClosedBy: '' } }, { upsert: true });
      return res.json(values);
    } catch (error) {
      console.error('Unable to save COBRA enrollment:', error);
      return res.status(500).json({ error: 'COBRA enrollment could not be saved.' });
    } finally { await client.close(); }
  });

  router.put('/terminations/:employeeId/cobra/close', async (req, res) => {
    const employeeId = req.params.employeeId;
    if (!ObjectId.isValid(employeeId)) return res.status(400).json({ error: 'Invalid employee.' });
    const client = createClient();
    try {
      await client.connect();
      const collection = client.db(databaseName).collection('employee_hr_termination');
      const existing = await collection.findOne({ employeeId });
      if (!existing?.cobraStartDate) return res.status(400).json({ error: 'A COBRA enrollment record is required before closing.' });
      if (!existing?.cobraEndDate) return res.status(400).json({ error: 'Enter the COBRA End Date before closing this record.' });
      if (existing.cobraClosedAt) return res.status(409).json({ error: 'This COBRA record is already closed.' });
      const reviewer = clean(req.adminSession?.email).toLowerCase();
      const values = { cobraClosedAt: new Date(), cobraClosedBy: reviewer, updatedAt: new Date(), updatedBy: reviewer };
      await collection.updateOne({ employeeId }, { $set: values });
      return res.json(values);
    } catch (error) {
      console.error('Unable to close COBRA enrollment:', error);
      return res.status(500).json({ error: 'COBRA enrollment could not be closed.' });
    } finally { await client.close(); }
  });

  const DEFAULT_TERMINATION_FILE_TRACKER_FIELDS = [
    { id: 'terminationFilesMoved', label: 'Move files and I-9 to Termination', options: ['Yes', 'No'], order: 0, active: true },
  ];

  // Termination uses its own catalog and never copies New Hire settings.
  async function ensureTerminationTrackerCatalog(db) {
    const collectionName = 'hr_termination_file_tracker_fields';
    const collection = db.collection(collectionName);
    if (await collection.countDocuments({}) === 0) {
      await collection.insertMany(DEFAULT_TERMINATION_FILE_TRACKER_FIELDS);
    }
    return collection;
  }

  async function getTerminationTrackerCatalog(db, includeInactive = false) {
    await ensureTerminationTrackerCatalog(db);
    return getTrackerCatalog(db, includeInactive, 'hr_termination_file_tracker_fields');
  }

  async function syncOpenTerminationTrackers(db) {
    const catalog = await getTerminationTrackerCatalog(db);
    const records = (await db.collection('employee_hr_termination').find({ 'fileTracker.finalLockedAt': { $in: [null, ''] } }).toArray()).filter(record => !trackerCatalogMatches(record.fileTracker, catalog));
    if (!records.length) return;
    await db.collection('employee_hr_termination').bulkWrite(records.map(record => ({ updateOne: { filter: { _id: record._id }, update: { $set: { fileTracker: { ...trackerForCatalog(record.fileTracker, catalog), confirmationDate: '', submittedAt: null, submittedBy: null, finalLockedAt: null, finalLockedBy: null } } } } })));
  }

  async function restoreTerminationCatalogFromSnapshots(db) {
    const migrationId = 'restore-termination-catalog-from-termination-history-v2';
    const migrations = db.collection('hr_platform_migrations');
    if (await migrations.findOne({ id: migrationId })) return;
    await migrations.createIndex({ id: 1 }, { unique: true });
    try {
      await migrations.insertOne({ id: migrationId, status: 'running', startedAt: new Date() });
    } catch (error) {
      if (error?.code === 11000) return;
      throw error;
    }
    const trackerRecords = await db.collection('employee_hr_termination').find({ 'fileTracker.fieldsSnapshot.0': { $exists: true } }).sort({ updatedAt: -1, createdAt: -1 }).toArray();
    const meaningfulRecord = trackerRecords.find(record => record.fileTracker?.submittedAt || record.fileTracker?.finalLockedAt || Object.values(record.fileTracker?.responses || {}).some(Boolean));
    const selectedRecord = meaningfulRecord || trackerRecords[0];
    let restoredFields = selectedRecord?.fileTracker?.fieldsSnapshot;
    let source = selectedRecord ? `termination-record:${selectedRecord.employeeId}` : '';
    if (!Array.isArray(restoredFields) || !restoredFields.length) {
      const archivedSharedCatalog = await db.collection('hr_file_tracker_fields_history').find({}).sort({ archivedAt: -1 }).limit(1).toArray();
      restoredFields = archivedSharedCatalog[0]?.fields?.filter(field => field.deleted !== true);
      source = archivedSharedCatalog.length ? 'catalog-archive-before-new-hire-restore' : 'defaults';
    }
    if (!Array.isArray(restoredFields) || !restoredFields.length) restoredFields = DEFAULT_FILE_TRACKER_FIELDS;
    const normalized = restoredFields.map(field => ({ id: clean(field.id), label: clean(field.label), options: Array.isArray(field.options) ? field.options.map(clean).filter(Boolean) : [], order: Number(field.order || 0), active: field.active !== false }));
    const catalog = db.collection('hr_termination_file_tracker_fields');
    const previous = await catalog.find({}).toArray();
    await db.collection('hr_termination_file_tracker_fields_history').insertOne({ migrationId, fields: previous, archivedAt: new Date(), reason: 'Archived before restoring the Termination catalog from Termination-only tracker history' });
    await catalog.updateMany({}, { $set: { deleted: true, deletedAt: new Date(), deletedBy: 'system-recovery' } });
    await catalog.bulkWrite(normalized.map(field => ({ updateOne: { filter: { id: field.id }, update: { $set: { ...field, deleted: false, restoredAt: new Date(), restoredBy: 'system-recovery' }, $unset: { deletedAt: '', deletedBy: '' } }, upsert: true } })));
    await migrations.updateOne({ id: migrationId }, { $set: { status: 'complete', completedAt: new Date(), source, restoredFieldCount: normalized.length } });
  }

  router.get('/termination-file-tracker-fields', async (req, res) => {
    const client = createClient();
    try {
      await client.connect();
      const fields = await getTerminationTrackerCatalog(client.db(databaseName), req.query.includeInactive === 'true');
      return res.json({ fields });
    } catch (error) {
      console.error('Unable to load Termination File Tracker fields:', error);
      return res.status(500).json({ error: 'Termination File Tracker settings could not be loaded.' });
    } finally { await client.close(); }
  });

  router.post('/termination-file-tracker-fields', async (req, res) => {
    const client = createClient();
    try {
      const result = sanitizeTrackerCatalogField({ ...req.body, id: crypto.randomUUID() });
      if (result.error) return res.status(400).json({ error: result.error });
      await client.connect();
      const db = client.db(databaseName);
      const collection = await ensureTerminationTrackerCatalog(db);
      result.field.order = await collection.countDocuments({});
      await collection.insertOne({ ...result.field, createdAt: new Date(), createdBy: req.adminSession?.email || null });
      await syncOpenTerminationTrackers(db);
      return res.status(201).json({ field: result.field });
    } catch (error) {
      console.error('Unable to add Termination File Tracker field:', error);
      return res.status(500).json({ error: 'The termination checklist item could not be added.' });
    } finally { await client.close(); }
  });

  router.put('/termination-file-tracker-fields/:fieldId', async (req, res) => {
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const collection = await ensureTerminationTrackerCatalog(db);
      const existing = await collection.findOne({ id: req.params.fieldId });
      if (!existing) return res.status(404).json({ error: 'Termination checklist item not found.' });
      const result = sanitizeTrackerCatalogField(req.body, existing);
      if (result.error) return res.status(400).json({ error: result.error });
      await collection.updateOne({ id: existing.id }, { $set: { ...result.field, updatedAt: new Date(), updatedBy: req.adminSession?.email || null } });
      await syncOpenTerminationTrackers(db);
      return res.json({ field: result.field });
    } catch (error) {
      console.error('Unable to update Termination File Tracker field:', error);
      return res.status(500).json({ error: 'The termination checklist item could not be updated.' });
    } finally { await client.close(); }
  });

  router.delete('/termination-file-tracker-fields/:fieldId', async (req, res) => {
    const client = createClient();
    try {
      await client.connect();
      const collection = await ensureTerminationTrackerCatalog(client.db(databaseName));
      const existing = await collection.findOne({ id: req.params.fieldId, deleted: { $ne: true } });
      if (!existing) return res.status(404).json({ error: 'Termination checklist item not found.' });
      await collection.updateOne({ id: existing.id }, { $set: { deleted: true, deletedAt: new Date(), deletedBy: req.adminSession?.email || null } });
      await syncOpenTerminationTrackers(client.db(databaseName));
      return res.json({ success: true, fieldId: existing.id });
    } catch (error) {
      console.error('Unable to delete Termination File Tracker field:', error);
      return res.status(500).json({ error: 'The termination checklist item could not be deleted.' });
    } finally { await client.close(); }
  });

  router.put('/terminations/:employeeId/file-tracker', async (req, res) => {
    const employeeId = req.params.employeeId;
    if (!ObjectId.isValid(employeeId)) return res.status(400).json({ error: 'Invalid employee.' });
    const action = clean(req.body?.action || 'save').toLowerCase();
    const confirmationDate = clean(req.body?.confirmationDate);
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const collection = db.collection('employee_hr_termination');
      const existing = await collection.findOne({ employeeId }) || {};
      if (existing.fileTracker?.finalLockedAt) return res.status(409).json({ error: 'This Termination File Tracker is locked and cannot be modified.' });
      if (action === 'lock') {
        if (clean(req.adminSession?.email).toLowerCase() !== finalReviewerEmail) return res.status(403).json({ error: 'Only the upper-level manager can lock the Termination File Tracker.' });
        if (!existing.fileTracker?.submittedAt) return res.status(400).json({ error: 'An administrator must confirm the tracker before it can be locked.' });
        const fileTracker = { ...existing.fileTracker, finalLockedAt: new Date(), finalLockedBy: finalReviewerEmail };
        await collection.updateOne({ employeeId }, { $set: { fileTracker, updatedAt: new Date(), updatedBy: finalReviewerEmail } }, { upsert: true });
        return res.json({ fileTracker });
      }
      const catalog = existing.fileTracker?.fieldsSnapshot || await getTerminationTrackerCatalog(db);
      const tracker = sanitizeFileTracker(req.body?.fileTracker, catalog);
      const commentFields = commentAudit(existing.fileTracker || {}, tracker.comments, req.adminSession?.email || null);
      const submit = action === 'submit';
      if (submit && (!fileTrackerComplete(tracker, catalog) || !validDate(confirmationDate) || !confirmationDate)) return res.status(400).json({ error: 'Complete every checklist item and enter the confirmation date before confirming.' });
      const fileTracker = { ...tracker, ...commentFields, fieldsSnapshot: catalog, confirmationDate: submit ? confirmationDate : '', submittedAt: submit ? new Date() : null, submittedBy: submit ? req.adminSession?.email : null, finalLockedAt: null, finalLockedBy: null };
      await collection.updateOne({ employeeId }, { $set: { fileTracker, updatedAt: new Date(), updatedBy: req.adminSession?.email || null } }, { upsert: true });
      return res.json({ fileTracker });
    } catch (error) {
      console.error('Unable to save Termination File Tracker:', error);
      return res.status(500).json({ error: 'The Termination File Tracker could not be saved.' });
    } finally { await client.close(); }
  });

  router.put('/terminations/:employeeId/checks', async (req, res) => {
    const employeeId = req.params.employeeId;
    const action = clean(req.body?.action).toLowerCase();
    if (!ObjectId.isValid(employeeId)) return res.status(400).json({ error: 'Invalid employee.' });
    const fieldsByAction = {
      'payroll-check': ['payrollCheckedAt', 'payrollCheckedBy'],
      'payroll-final-review': ['payrollFinalReviewedAt', 'payrollFinalReviewedBy'],
      'payroll-final-review-undo': ['payrollFinalReviewedAt', 'payrollFinalReviewedBy'],
      'follow-up-check': ['followUpCheckedAt', 'followUpCheckedBy'],
      'follow-up-final-review': ['followUpFinalReviewedAt', 'followUpFinalReviewedBy'],
      'insurance-cobra-check': ['insuranceCobraCheckedAt', 'insuranceCobraCheckedBy'],
      'retirement-check': ['retirementCheckedAt', 'retirementCheckedBy'],
    };
    const fields = fieldsByAction[action];
    if (!fields) return res.status(400).json({ error: 'Invalid review action.' });
    const reviewerEmail = clean(req.adminSession?.email).toLowerCase();
    if (['payroll-final-review', 'payroll-final-review-undo', 'follow-up-final-review'].includes(action) && reviewerEmail !== finalReviewerEmail) return res.status(403).json({ error: 'Only the authorized upper-level manager can perform final review.' });
    const client = createClient();
    try {
      await client.connect();
      const collection = client.db(databaseName).collection('employee_hr_termination');
      const existing = await collection.findOne({ employeeId });
      if (!existing?.finalPayrollDate) return res.status(400).json({ error: 'Complete Termination Details before taking action.' });
      if (action === 'payroll-final-review' && !existing.payrollCheckedAt) return res.status(400).json({ error: 'Payroll Check must be completed first.' });
      if (action === 'follow-up-check' && (!existing.pendingIssues || !existing.payrollFinalReviewedAt)) return res.status(400).json({ error: 'Final Pay Review must be completed before checking follow-up issues.' });
      if (action === 'follow-up-final-review' && (!existing.pendingIssues || !existing.followUpCheckedAt)) return res.status(400).json({ error: 'Follow-up Issues Check must be completed first.' });
      if (action === 'payroll-final-review-undo') {
        await collection.updateOne({ employeeId }, { $unset: { payrollFinalReviewedAt: '', payrollFinalReviewedBy: '' }, $set: { updatedAt: new Date(), updatedBy: reviewerEmail } });
        return res.json({ payrollFinalReviewedAt: null, payrollFinalReviewedBy: '' });
      }
      if (existing?.[fields[0]]) return res.status(409).json({ error: 'This action has already been completed.' });
      const values = { [fields[0]]: new Date(), [fields[1]]: reviewerEmail, updatedAt: new Date(), updatedBy: reviewerEmail };
      await collection.updateOne({ employeeId }, { $set: values }, { upsert: true });
      return res.json(values);
    } catch (error) {
      console.error('Unable to save termination action:', error);
      return res.status(500).json({ error: 'Termination action could not be saved.' });
    } finally { await client.close(); }
  });

  async function terminationReportRows(db) {
    const employees = await db.collection('employees').find({ $or: [{ 'Position Status': /^terminated$/i }, { 'Termination Date': { $exists: true, $nin: ['', null] } }] }).toArray();
    const ids = employees.map(employee => String(employee._id));
    const records = ids.length ? await db.collection('employee_hr_termination').find({ employeeId: { $in: ids } }).toArray() : [];
    const byId = new Map(records.map(record => [String(record.employeeId), record]));
    return employees.map(employee => ({ employee, record: byId.get(String(employee._id)) || {} }));
  }

  router.get('/terminations/reports/cobra.xlsx', async (_req, res) => {
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const rows = (await terminationReportRows(db)).filter(({ record }) => clean(record.cobraStartDate));
      const manualRows = await db.collection('hr_manual_cobra').find({ cobraStartDate: { $exists: true, $nin: ['', null] } }).toArray();
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('COBRA Enrollments');
      sheet.columns = [
        { header: 'Employee', key: 'name', width: 28 }, { header: 'Email', key: 'email', width: 32 },
        { header: 'Termination Date', key: 'terminationDate', width: 18 }, { header: 'COBRA Start Date', key: 'startDate', width: 20 },
        { header: 'COBRA End Date', key: 'endDate', width: 20 }, { header: 'Status', key: 'status', width: 16 },
        { header: 'Last Updated By', key: 'updatedBy', width: 32 }, { header: 'Closed At', key: 'closedAt', width: 24 },
        { header: 'Closed By', key: 'closedBy', width: 32 },
      ];
      rows.sort((a, b) => clean(a.record.cobraStartDate).localeCompare(clean(b.record.cobraStartDate))).forEach(({ employee, record }) => sheet.addRow({
        name: [clean(employee['First Name']), clean(employee['Last Name'])].filter(Boolean).join(' '), email: clean(employee.Email),
        terminationDate: clean(employee['Termination Date']), startDate: clean(record.cobraStartDate), endDate: clean(record.cobraEndDate),
        status: record.cobraClosedAt ? 'Closed' : record.cobraEndDate ? 'Ready to Close' : 'Active', updatedBy: clean(record.cobraUpdatedBy),
        closedAt: record.cobraClosedAt || '', closedBy: clean(record.cobraClosedBy),
      }));
      manualRows.sort((a, b) => clean(a.cobraStartDate).localeCompare(clean(b.cobraStartDate))).forEach(record => sheet.addRow({
        name: clean(record.name), email: clean(record.email), terminationDate: clean(record.terminationDate), startDate: clean(record.cobraStartDate), endDate: clean(record.cobraEndDate),
        status: record.cobraClosedAt ? 'Closed' : record.cobraEndDate ? 'Ready to Close' : 'Active', updatedBy: clean(record.cobraUpdatedBy),
        closedAt: record.cobraClosedAt || '', closedBy: clean(record.cobraClosedBy),
      }));
      sheet.getRow(1).font = { bold: true };
      return await sendWorkbook(res, workbook, `COBRA_Enrollment_Report_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (error) {
      console.error('Unable to create COBRA enrollment report:', error);
      return res.status(500).json({ error: 'The COBRA enrollment report could not be created.' });
    } finally { await client.close(); }
  });

  const manualCobraValues = body => {
    const values = {
      name: clean(body?.name), email: clean(body?.email), terminationDate: clean(body?.terminationDate),
      cobraStartDate: clean(body?.cobraStartDate), cobraEndDate: clean(body?.cobraEndDate),
    };
    let error = '';
    if (!values.name) error = 'Employee Name is required.';
    else if (!values.terminationDate || !validDate(values.terminationDate)) error = 'Eligibility / Termination Date is required.';
    else if (!values.cobraStartDate || !validDate(values.cobraStartDate)) error = 'COBRA Start Date is required.';
    else if (!validDate(values.cobraEndDate)) error = 'COBRA End Date must use YYYY-MM-DD format.';
    else if (values.cobraEndDate && values.cobraEndDate < values.cobraStartDate) error = 'COBRA End Date cannot be before the Start Date.';
    return { values, error };
  };

  router.get('/terminations/cobra/manual', async (_req, res) => {
    const client = createClient();
    try {
      await client.connect();
      const records = await client.db(databaseName).collection('hr_manual_cobra').find({}).toArray();
      return res.json(records.map(record => ({
        id: String(record._id), name: clean(record.name), email: clean(record.email), terminationDate: clean(record.terminationDate),
        cobraStartDate: clean(record.cobraStartDate), cobraEndDate: clean(record.cobraEndDate), cobraUpdatedAt: record.cobraUpdatedAt || null,
        cobraUpdatedBy: clean(record.cobraUpdatedBy), cobraClosedAt: record.cobraClosedAt || null, cobraClosedBy: clean(record.cobraClosedBy),
        manualCobra: true,
      })));
    } catch (error) {
      console.error('Unable to load manual COBRA participants:', error);
      return res.status(500).json({ error: 'Manual COBRA participants could not be loaded.' });
    } finally { await client.close(); }
  });

  router.post('/terminations/cobra/manual', async (req, res) => {
    const parsed = manualCobraValues(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const client = createClient();
    try {
      await client.connect();
      const reviewer = clean(req.adminSession?.email).toLowerCase();
      const record = { ...parsed.values, manualCobra: true, cobraUpdatedAt: new Date(), cobraUpdatedBy: reviewer, createdAt: new Date(), createdBy: reviewer, updatedAt: new Date(), updatedBy: reviewer };
      const result = await client.db(databaseName).collection('hr_manual_cobra').insertOne(record);
      return res.status(201).json({ id: String(result.insertedId), ...record });
    } catch (error) {
      console.error('Unable to add manual COBRA participant:', error);
      return res.status(500).json({ error: 'Manual COBRA participant could not be added.' });
    } finally { await client.close(); }
  });

  router.put('/terminations/cobra/manual/:id', async (req, res) => {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid COBRA record.' });
    const cobraStartDate = clean(req.body?.cobraStartDate); const cobraEndDate = clean(req.body?.cobraEndDate);
    if (!cobraStartDate || !validDate(cobraStartDate)) return res.status(400).json({ error: 'COBRA Start Date is required.' });
    if (!validDate(cobraEndDate) || (cobraEndDate && cobraEndDate < cobraStartDate)) return res.status(400).json({ error: 'Select a valid COBRA End Date on or after the Start Date.' });
    const client = createClient();
    try {
      await client.connect(); const collection = client.db(databaseName).collection('hr_manual_cobra');
      const existing = await collection.findOne({ _id: new ObjectId(req.params.id) });
      if (!existing) return res.status(404).json({ error: 'Manual COBRA participant not found.' });
      if (existing.cobraClosedAt) return res.status(409).json({ error: 'This COBRA record is closed and cannot be modified.' });
      const reviewer = clean(req.adminSession?.email).toLowerCase();
      const values = { cobraStartDate, cobraEndDate, cobraUpdatedAt: new Date(), cobraUpdatedBy: reviewer, updatedAt: new Date(), updatedBy: reviewer };
      await collection.updateOne({ _id: existing._id }, { $set: values }); return res.json(values);
    } catch (error) { console.error('Unable to update manual COBRA participant:', error); return res.status(500).json({ error: 'Manual COBRA participant could not be updated.' }); }
    finally { await client.close(); }
  });

  router.put('/terminations/cobra/manual/:id/close', async (req, res) => {
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid COBRA record.' });
    const client = createClient();
    try {
      await client.connect(); const collection = client.db(databaseName).collection('hr_manual_cobra');
      const existing = await collection.findOne({ _id: new ObjectId(req.params.id) });
      if (!existing?.cobraStartDate) return res.status(404).json({ error: 'Manual COBRA participant not found.' });
      if (!existing.cobraEndDate) return res.status(400).json({ error: 'Enter the COBRA End Date before closing this record.' });
      if (existing.cobraClosedAt) return res.status(409).json({ error: 'This COBRA record is already closed.' });
      const reviewer = clean(req.adminSession?.email).toLowerCase(); const values = { cobraClosedAt: new Date(), cobraClosedBy: reviewer, updatedAt: new Date(), updatedBy: reviewer };
      await collection.updateOne({ _id: existing._id }, { $set: values }); return res.json(values);
    } catch (error) { console.error('Unable to close manual COBRA participant:', error); return res.status(500).json({ error: 'Manual COBRA participant could not be closed.' }); }
    finally { await client.close(); }
  });

  function terminationReportFilter(req) {
    const employeeName = clean(req.query.employeeName).toLowerCase();
    const terminationDateFrom = clean(req.query.terminationDateFrom);
    const terminationDateTo = clean(req.query.terminationDateTo);
    const error = (terminationDateFrom && !validDate(terminationDateFrom))
      || (terminationDateTo && !validDate(terminationDateTo))
      || (terminationDateFrom && terminationDateTo && terminationDateFrom > terminationDateTo)
      ? 'Select a valid Termination Date From and To.'
      : '';
    const matches = ({ employee }) => {
      const firstName = clean(employee?.['First Name']);
      const lastName = clean(employee?.['Last Name']);
      const searchableName = `${firstName} ${lastName} ${lastName}, ${firstName}`.toLowerCase();
      const terminationDate = clean(employee?.['Termination Date']).slice(0, 10);
      if (employeeName && !searchableName.includes(employeeName)) return false;
      if (terminationDateFrom && terminationDate < terminationDateFrom) return false;
      if (terminationDateTo && terminationDate > terminationDateTo) return false;
      return true;
    };
    return { error, matches };
  }

  router.get('/terminations/reports/file-tracker.xlsx', async (req, res) => {
    const reportFilter = terminationReportFilter(req);
    if (reportFilter.error) return res.status(400).json({ error: reportFilter.error });
    const client = createClient();
    try {
      await client.connect(); const db = client.db(databaseName); const rows = (await terminationReportRows(db)).filter(reportFilter.matches);
      const workbook = new ExcelJS.Workbook(); const sheet = workbook.addWorksheet('Termination File Trackers');
      const catalog = await getTerminationTrackerCatalog(db, true);
      sheet.columns = [{ header: 'Employee', key: 'name', width: 28 }, { header: 'Termination Date', key: 'terminationDate', width: 18 }, { header: 'Termination Type', key: 'terminationType', width: 18 }, { header: 'Pay Category', key: 'payCategory', width: 18 }, { header: 'Employee Folder', key: 'folder', width: 45 }, ...catalog.map(field => ({ header: field.label, key: `f_${field.id}`, width: 24 })), { header: 'Comments', key: 'comments', width: 45 }, { header: 'Admin Checked By', key: 'admin', width: 30 }, { header: 'Final Reviewed By', key: 'final', width: 30 }, { header: 'Status', key: 'status', width: 20 }];
      rows.forEach(({ employee, record }) => { const tracker = record.fileTracker || {}; const row = { name: [clean(employee['First Name']), clean(employee['Last Name'])].filter(Boolean).join(' '), terminationDate: clean(employee['Termination Date']), terminationType: clean(employee['Termination Type']) || 'Not Recorded', payCategory: clean(employee['Pay Category']), folder: clean(record.employeeFolderUrl), comments: clean(tracker.comments), admin: clean(tracker.submittedBy), final: clean(tracker.finalLockedBy), status: tracker.finalLockedAt ? 'Final Reviewed' : tracker.submittedAt ? 'Admin Checked' : 'In Process' }; catalog.forEach(field => { row[`f_${field.id}`] = clean(tracker.responses?.[field.id]); }); sheet.addRow(row); });
      sheet.getRow(1).font = { bold: true }; return await sendWorkbook(res, workbook, `Termination_File_Trackers_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (error) { console.error('Unable to create termination tracker report:', error); return res.status(500).json({ error: 'The termination tracker report could not be created.' }); } finally { await client.close(); }
  });

  router.get('/terminations/reports/tasks.xlsx', async (req, res) => {
    const reportFilter = terminationReportFilter(req);
    if (reportFilter.error) return res.status(400).json({ error: reportFilter.error });
    const client = createClient();
    try {
      await client.connect(); const rows = (await terminationReportRows(client.db(databaseName))).filter(reportFilter.matches); const workbook = new ExcelJS.Workbook(); const sheet = workbook.addWorksheet('Termination Tasks');
      sheet.columns = [{ header: 'Employee', key: 'name', width: 28 }, { header: 'Termination Date', key: 'terminationDate', width: 18 }, { header: 'Termination Type', key: 'terminationType', width: 18 }, { header: 'Pay Category', key: 'payCategory', width: 18 }, { header: 'Task', key: 'task', width: 28 }, { header: 'Task Date', key: 'date', width: 18 }, { header: 'Status', key: 'status', width: 24 }, { header: 'Checked By', key: 'checkedBy', width: 30 }, { header: 'Final Reviewed By', key: 'finalBy', width: 30 }, { header: 'Notes', key: 'notes', width: 45 }];
      rows.forEach(({ employee, record }) => { const base = { name: [clean(employee['First Name']), clean(employee['Last Name'])].filter(Boolean).join(' '), terminationDate: clean(employee['Termination Date']), terminationType: clean(employee['Termination Type']) || 'Not Recorded', payCategory: clean(employee['Pay Category']) }; const add = (task, date, checked, final, notes = '') => sheet.addRow({ ...base, task, date: clean(date), status: final ? 'Finished' : checked ? 'In Process - Final Review Needed' : 'Unfinished', checkedBy: clean(checked?.by), finalBy: clean(final?.by), notes }); add('Final Pay', record.finalPayrollDate, record.payrollCheckedAt && { by: record.payrollCheckedBy }, record.payrollFinalReviewedAt && { by: record.payrollFinalReviewedBy }); if (record.pendingIssues) add('Payroll Follow-up Issues', record.payrollFollowThroughUntil, record.followUpCheckedAt && { by: record.followUpCheckedBy }, record.followUpFinalReviewedAt && { by: record.followUpFinalReviewedBy }, clean(record.pendingIssuesNotes)); if (record.insuranceParticipation === 'participated') add('Insurance & COBRA', record.insuranceEndingDate, record.insuranceCobraCheckedAt && { by: record.insuranceCobraCheckedBy }, record.insuranceCobraCheckedAt && { by: record.insuranceCobraCheckedBy }); if (record.cobraStartDate) sheet.addRow({ ...base, task: 'COBRA Enrollment', date: clean(record.cobraStartDate), status: record.cobraClosedAt ? 'Closed' : record.cobraEndDate ? 'Ready to Close' : 'Active', checkedBy: clean(record.cobraUpdatedBy), finalBy: clean(record.cobraClosedBy), notes: record.cobraEndDate ? `COBRA End Date: ${clean(record.cobraEndDate)}` : 'COBRA coverage is active' }); if (record.retirementParticipation === 'participated') add('401(k)', record.retirementEndingDate, record.retirementCheckedAt && { by: record.retirementCheckedBy }, record.retirementCheckedAt && { by: record.retirementCheckedBy }); });
      sheet.getRow(1).font = { bold: true }; return await sendWorkbook(res, workbook, `Termination_All_Tasks_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (error) { console.error('Unable to create termination task report:', error); return res.status(500).json({ error: 'The termination task report could not be created.' }); } finally { await client.close(); }
  });

  router.get('/leaves', async (_req, res) => {
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const leaveEmployees = await db.collection('employees').find({
        'Position Status': /^leave$/i,
        $or: [
          { 'Termination Date': { $exists: false } },
          { 'Termination Date': '' },
          { 'Termination Date': null },
        ],
      }).toArray();
      const leaveEmployeeIds = leaveEmployees.map(employee => String(employee._id));
      const leaveRecords = await db.collection('employee_hr_leave').find({ active: true }).toArray();
      const medicalCatalog = await getMedicalTrackerCatalog(db);
      const previouslyLockedTrackers = leaveRecords.filter(record => record.medicalFileTracker?.finalLockedAt || record.medicalFileTracker?.finalLockedBy);
      if (previouslyLockedTrackers.length) {
        await db.collection('employee_hr_leave').bulkWrite(previouslyLockedTrackers.map(record => {
          record.medicalFileTracker = { ...(record.medicalFileTracker || {}), finalLockedAt: null, finalLockedBy: '' };
          return { updateOne: { filter: { _id: record._id }, update: { $unset: { 'medicalFileTracker.finalLockedAt': '', 'medicalFileTracker.finalLockedBy': '' } } } };
        }));
      }
      const existingIds = new Set(leaveRecords.map(record => clean(record.employeeId)));
      const missingIds = leaveEmployeeIds.filter(employeeId => !existingIds.has(employeeId));
      if (missingIds.length) {
        const now = new Date();
        const inheritedLinks = new Map(await Promise.all(missingIds.map(async employeeId => [employeeId, await findExistingEmployeeFolderUrl(db, employeeId)])));
        await db.collection('employee_hr_leave').bulkWrite(missingIds.map(employeeId => ({
          updateOne: {
            filter: { employeeId, active: true },
            update: { $setOnInsert: { employeeId, active: true, employeeStatus: 'Leave', leaveStartedAt: now, createdAt: now, createdBy: 'system-status-sync', medicalFolderUrl: inheritedLinks.get(employeeId) || '', medicalFileTracker: { fieldsSnapshot: medicalCatalog, responses: {}, comments: '' } } },
            upsert: true,
          },
        })));
        missingIds.forEach(employeeId => leaveRecords.push({ employeeId, active: true, employeeStatus: 'Leave', leaveStartedAt: now, medicalFolderUrl: inheritedLinks.get(employeeId) || '', medicalFileTracker: { fieldsSnapshot: medicalCatalog, responses: {}, comments: '' } }));
      }
      // Manager changes apply to every currently open case. Preserve responses
      // for unchanged item IDs while adding, renaming, or removing catalog items.
      const catalogFingerprint = JSON.stringify(medicalCatalog.map(field => ({ id: field.id, label: field.label, options: field.options, active: field.active })));
      const recordsNeedingCatalogSync = leaveRecords.filter(record => JSON.stringify((record.medicalFileTracker?.fieldsSnapshot || []).map(field => ({ id: field.id, label: field.label, options: field.options, active: field.active }))) !== catalogFingerprint);
      if (recordsNeedingCatalogSync.length) {
        await db.collection('employee_hr_leave').bulkWrite(recordsNeedingCatalogSync.map(record => {
          const existingTracker = record.medicalFileTracker || {}; const responses = {};
          medicalCatalog.forEach(field => { responses[field.id] = field.options.includes(clean(existingTracker.responses?.[field.id])) ? clean(existingTracker.responses?.[field.id]) : ''; });
          record.medicalFileTracker = { ...existingTracker, fieldsSnapshot: medicalCatalog, responses, checkedAt: null, checkedBy: '', finalLockedAt: null, finalLockedBy: '' };
          return { updateOne: { filter: { _id: record._id }, update: { $set: { medicalFileTracker: record.medicalFileTracker } } } };
        }));
      }
      // Open cases stay in this workspace after Company App returns the employee
      // to Active. Termination hides the case here but never deletes its history.
      const allLeaveRecords = await db.collection('employee_hr_leave').find({}).toArray();
      const recordEmployeeIds = [...new Set(allLeaveRecords.map(record => clean(record.employeeId)).filter(value => ObjectId.isValid(value)))];
      const employees = recordEmployeeIds.length ? await db.collection('employees').find({ _id: { $in: recordEmployeeIds.map(employeeId => new ObjectId(employeeId)) } }).toArray() : [];
      const employeeById = new Map(employees.map(employee => [String(employee._id), employee]));
      return res.json(allLeaveRecords.map(record => {
        const employee = employeeById.get(clean(record.employeeId)) || record.employeeSnapshot || {};
        return {
          id: clean(record.employeeId), leaveRecordId: record._id ? String(record._id) : '',
          name: [clean(employee['First Name']), clean(employee['Last Name'])].filter(Boolean).join(' '),
          email: clean(employee.Email), phone: clean(employee.Phone), status: clean(employee['Position Status']) || clean(record.employeeStatus) || 'Active',
          hireDate: clean(employee['Hire Date'] || employee['First Day']),
          department: clean(employee['Home Department'] || employee.Department), jobTitle: clean(employee['Job Title']),
          location: clean(employee.Location), supervisor: [clean(employee['Supervisor First Name']), clean(employee['Supervisor Last Name'])].filter(Boolean).join(' '),
          leaveStartedAt: record.leaveStartedAt || record.createdAt || null,
          returnedAt: record.returnedAt || null, caseStatus: record.active === true ? 'Open' : 'Closed',
          anticipatedReturnDate: clean(record.anticipatedReturnDate), actualReturnDate: clean(record.actualReturnDate),
          medicalFolderUrl: clean(record.medicalFolderUrl), payrollStartDate: clean(record.payrollStartDate), payrollEndDate: clean(record.payrollEndDate), firstPayrollAfterLeaveDate: clean(record.firstPayrollAfterLeaveDate),
          insuranceStatus: clean(record.insuranceStatus), insuranceEndDate: clean(record.insuranceEndDate), caseLogs: Array.isArray(record.caseLogs) ? record.caseLogs : [],
          medicalFileTracker: record.medicalFileTracker || {},
          closeRequestedAt: record.closeRequestedAt || null, closeRequestedBy: clean(record.closeRequestedBy),
        };
      }).filter(record => record.id).sort((left, right) => left.name.localeCompare(right.name) || clean(left.leaveStartedAt).localeCompare(clean(right.leaveStartedAt))));
    } catch (error) {
      console.error('Unable to load Leave records:', error);
      return res.status(500).json({ error: 'FMLA / ADA / Medical Leave records could not be loaded.' });
    } finally { await client.close(); }
  });

  const medicalTrackerCollection = 'hr_medical_leave_file_tracker_fields';
  const defaultMedicalTrackerFields = [
    { id: 'leaveDocumentation', label: 'Leave Documentation', options: ['Complete', 'Missing', 'Not Applicable'], order: 0, active: true },
    { id: 'medicalCertification', label: 'Medical Certification', options: ['Complete', 'Missing', 'Not Applicable'], order: 1, active: true },
    { id: 'employeeNotice', label: 'Employee Notice / Communication', options: ['Complete', 'Missing', 'Not Applicable'], order: 2, active: true },
  ];
  async function ensureMedicalTrackerCatalog(db) {
    const collection = db.collection(medicalTrackerCollection);
    if (await collection.countDocuments({}) === 0) await collection.insertMany(defaultMedicalTrackerFields);
    return collection;
  }
  async function getMedicalTrackerCatalog(db, includeInactive = false) {
    const collection = await ensureMedicalTrackerCatalog(db);
    const fields = await collection.find({ deleted: { $ne: true } }).sort({ order: 1, label: 1 }).toArray();
    return fields.map(({ _id, ...field }) => field).filter(field => includeInactive || field.active);
  }

  router.get('/medical-leave-file-tracker-fields', async (req, res) => {
    const client = createClient();
    try { await client.connect(); return res.json({ fields: await getMedicalTrackerCatalog(client.db(databaseName), req.query.includeInactive === 'true') }); }
    catch (error) { console.error('Unable to load Medical File Check fields:', error); return res.status(500).json({ error: 'Medical File Check settings could not be loaded.' }); }
    finally { await client.close(); }
  });
  router.post('/medical-leave-file-tracker-fields', async (req, res) => {
    const client = createClient();
    try {
      const result = sanitizeTrackerCatalogField({ ...req.body, id: crypto.randomUUID() }); if (result.error) return res.status(400).json({ error: result.error });
      await client.connect(); const collection = await ensureMedicalTrackerCatalog(client.db(databaseName)); result.field.order = await collection.countDocuments({});
      await collection.insertOne({ ...result.field, createdAt: new Date(), createdBy: req.adminSession?.email || null }); return res.status(201).json({ field: result.field });
    } catch (error) { console.error('Unable to add Medical File Check field:', error); return res.status(500).json({ error: 'The Medical File Check item could not be added.' }); }
    finally { await client.close(); }
  });
  router.put('/medical-leave-file-tracker-fields/:fieldId', async (req, res) => {
    const client = createClient();
    try {
      await client.connect(); const collection = await ensureMedicalTrackerCatalog(client.db(databaseName)); const existing = await collection.findOne({ id: req.params.fieldId });
      if (!existing) return res.status(404).json({ error: 'Medical File Check item not found.' }); const result = sanitizeTrackerCatalogField(req.body, existing); if (result.error) return res.status(400).json({ error: result.error });
      await collection.updateOne({ id: existing.id }, { $set: { ...result.field, updatedAt: new Date(), updatedBy: req.adminSession?.email || null } }); return res.json({ field: result.field });
    } catch (error) { console.error('Unable to update Medical File Check field:', error); return res.status(500).json({ error: 'The Medical File Check item could not be updated.' }); }
    finally { await client.close(); }
  });
  router.delete('/medical-leave-file-tracker-fields/:fieldId', async (req, res) => {
    const client = createClient();
    try {
      await client.connect(); const collection = await ensureMedicalTrackerCatalog(client.db(databaseName)); const existing = await collection.findOne({ id: req.params.fieldId, deleted: { $ne: true } });
      if (!existing) return res.status(404).json({ error: 'Medical File Check item not found.' }); await collection.updateOne({ id: existing.id }, { $set: { deleted: true, deletedAt: new Date(), deletedBy: req.adminSession?.email || null } }); return res.json({ success: true });
    } catch (error) { console.error('Unable to delete Medical File Check field:', error); return res.status(500).json({ error: 'The Medical File Check item could not be deleted.' }); }
    finally { await client.close(); }
  });

  router.put('/leaves/:employeeId/details', async (req, res) => {
    const employeeId = req.params.employeeId;
    const values = {
      leaveStartedAt: clean(req.body?.leaveStartedAt), anticipatedReturnDate: clean(req.body?.anticipatedReturnDate), actualReturnDate: clean(req.body?.actualReturnDate),
      medicalFolderUrl: clean(req.body?.medicalFolderUrl), payrollStartDate: clean(req.body?.payrollStartDate), payrollEndDate: clean(req.body?.payrollEndDate), insuranceStatus: clean(req.body?.insuranceStatus).toLowerCase(),
      firstPayrollAfterLeaveDate: clean(req.body?.firstPayrollAfterLeaveDate), insuranceEndDate: clean(req.body?.insuranceEndDate),
    };
    if (!ObjectId.isValid(employeeId)) return res.status(400).json({ error: 'Invalid employee.' });
    if (!values.leaveStartedAt || !validDate(values.leaveStartedAt)) return res.status(400).json({ error: 'Leave Started Date is required.' });
    if ([values.anticipatedReturnDate, values.actualReturnDate, values.payrollStartDate, values.payrollEndDate, values.firstPayrollAfterLeaveDate, values.insuranceEndDate].some(value => !validDate(value))) return res.status(400).json({ error: 'Dates must use YYYY-MM-DD format.' });
    if (values.medicalFolderUrl && !/^https:\/\//i.test(values.medicalFolderUrl)) return res.status(400).json({ error: 'Employee Medical File Folder must use a secure https:// link.' });
    if (values.payrollStartDate && values.payrollEndDate && values.payrollEndDate < values.payrollStartDate) return res.status(400).json({ error: 'STD Approved Ending Date cannot be before the Starting Date.' });
    if (!['ongoing', 'cobra', 'not_eligible'].includes(values.insuranceStatus)) return res.status(400).json({ error: 'Select Insurance Status as Ongoing, Ended/COBRA, or Not Eligible.' });
    if (values.insuranceStatus !== 'cobra') values.insuranceEndDate = '';
    const client = createClient();
    try {
      await client.connect(); const db = client.db(databaseName); const collection = db.collection('employee_hr_leave'); const now = new Date();
      const existing = await collection.findOne({ employeeId, active: true });
      if (!existing) return res.status(404).json({ error: 'Open leave case not found.' });
      const update = { $set: { ...values, updatedAt: now, updatedBy: clean(req.adminSession?.email).toLowerCase() }, $unset: { cobraStartDate: '' } };
      if (clean(existing.payrollStartDate) !== values.payrollStartDate || clean(existing.payrollEndDate) !== values.payrollEndDate || clean(existing.firstPayrollAfterLeaveDate) !== values.firstPayrollAfterLeaveDate) {
        Object.assign(update.$unset, { payrollCheckedAt: '', payrollCheckedBy: '', payrollFinalReviewedAt: '', payrollFinalReviewedBy: '' });
      }
      if (clean(existing.actualReturnDate) !== values.actualReturnDate || clean(existing.firstPayrollAfterLeaveDate) !== values.firstPayrollAfterLeaveDate) {
        Object.assign(update.$unset, { closeRequestedAt: '', closeRequestedBy: '' });
      }
      const result = await collection.updateOne({ _id: existing._id }, update);
      await saveCurrentEmployeeFolderUrl(db, employeeId, values.medicalFolderUrl, 'medical-leave', req.adminSession?.email);
      if (!result.matchedCount) return res.status(404).json({ error: 'Open leave case not found.' }); return res.json(values);
    } catch (error) { console.error('Unable to save Medical Leave details:', error); return res.status(500).json({ error: 'Medical Leave details could not be saved.' }); }
    finally { await client.close(); }
  });

  router.put('/leaves/:employeeId/medical-file-tracker', async (req, res) => {
    const employeeId = req.params.employeeId; if (!ObjectId.isValid(employeeId)) return res.status(400).json({ error: 'Invalid employee.' });
    const action = clean(req.body?.action || 'save').toLowerCase(); const client = createClient();
    try {
      await client.connect(); const db = client.db(databaseName); const collection = db.collection('employee_hr_leave'); const record = await collection.findOne({ employeeId, active: true });
      if (!record) return res.status(404).json({ error: 'Open leave case not found.' });
      const catalog = record.medicalFileTracker?.fieldsSnapshot || await getMedicalTrackerCatalog(db); const tracker = sanitizeFileTracker(req.body?.tracker || {}, catalog);
      if (!['save', 'check'].includes(action)) return res.status(400).json({ error: 'Invalid Medical File Check action.' });
      if (action === 'check' && !fileTrackerComplete(tracker, catalog)) return res.status(400).json({ error: 'Complete every Medical File Check item before confirming.' });
      const now = new Date(); const reviewer = clean(req.adminSession?.email).toLowerCase();
      const checked = action === 'check';
      const saved = { ...tracker, fieldsSnapshot: catalog, updatedAt: now, updatedBy: reviewer, checkedAt: checked ? (record.medicalFileTracker?.checkedAt || now) : null, checkedBy: checked ? (clean(record.medicalFileTracker?.checkedBy) || reviewer) : '' };
      await collection.updateOne({ _id: record._id }, { $set: { medicalFileTracker: saved, updatedAt: now, updatedBy: reviewer } }); return res.json({ medicalFileTracker: saved });
    } catch (error) { console.error('Unable to save Medical File Check:', error); return res.status(500).json({ error: 'The Medical File Check could not be saved.' }); }
    finally { await client.close(); }
  });

  router.put('/leaves/:employeeId/payroll-review', async (req, res) => {
    const employeeId = req.params.employeeId; const action = clean(req.body?.action).toLowerCase();
    if (!ObjectId.isValid(employeeId) || !['admin-check', 'final-review'].includes(action)) return res.status(400).json({ error: 'Invalid Medical Leave payroll action.' });
    const reviewer = clean(req.adminSession?.email).toLowerCase();
    if (action === 'final-review' && reviewer !== finalReviewerEmail) return res.status(403).json({ error: 'Only the upper-level manager can perform Payroll Final Review.' });
    const client = createClient();
    try {
      await client.connect(); const collection = client.db(databaseName).collection('employee_hr_leave'); const record = await collection.findOne({ employeeId, active: true });
      if (!record) return res.status(404).json({ error: 'Open leave case not found.' });
      if (!record.payrollStartDate) return res.status(400).json({ error: 'STD Approved Starting Date is required before Payroll Admin Check.' });
      if (action === 'final-review' && !record.payrollEndDate) return res.status(400).json({ error: 'STD Approved Ending Date is required before Payroll Final Review.' });
      if (action === 'final-review' && !record.payrollCheckedAt) return res.status(400).json({ error: 'Payroll Admin Check is required before final review.' });
      const now = new Date(); const set = action === 'admin-check'
        ? { payrollCheckedAt: now, payrollCheckedBy: reviewer, payrollFinalReviewedAt: null, payrollFinalReviewedBy: '', updatedAt: now, updatedBy: reviewer }
        : { payrollFinalReviewedAt: now, payrollFinalReviewedBy: reviewer, updatedAt: now, updatedBy: reviewer };
      await collection.updateOne({ _id: record._id }, { $set: set }); return res.json(set);
    } catch (error) { console.error('Unable to save Medical Leave payroll review:', error); return res.status(500).json({ error: 'Medical Leave payroll review could not be saved.' }); }
    finally { await client.close(); }
  });

  router.post('/leaves/:employeeId/logs', async (req, res) => {
    const employeeId = req.params.employeeId; const date = clean(req.body?.date); const description = clean(req.body?.description);
    if (!ObjectId.isValid(employeeId) || !date || !validDate(date) || !description) return res.status(400).json({ error: 'Log Date and Description are required.' });
    const client = createClient(); try {
      await client.connect(); const collection = client.db(databaseName).collection('employee_hr_leave'); const now = new Date(); const author = clean(req.adminSession?.email).toLowerCase();
      const entry = { id: crypto.randomUUID(), date, description, createdAt: now, createdBy: author, updatedAt: now, updatedBy: author };
      const result = await collection.updateOne({ employeeId, active: true }, { $push: { caseLogs: entry }, $set: { updatedAt: now, updatedBy: author } });
      if (!result.matchedCount) return res.status(404).json({ error: 'Open leave case not found.' }); return res.status(201).json({ entry });
    } catch (error) { console.error('Unable to add Medical Leave log:', error); return res.status(500).json({ error: 'The case log could not be added.' }); } finally { await client.close(); }
  });
  router.put('/leaves/:employeeId/logs/:logId', async (req, res) => {
    const employeeId = req.params.employeeId; const date = clean(req.body?.date); const description = clean(req.body?.description);
    if (!ObjectId.isValid(employeeId) || !date || !validDate(date) || !description) return res.status(400).json({ error: 'Log Date and Description are required.' });
    const client = createClient(); try {
      await client.connect(); const collection = client.db(databaseName).collection('employee_hr_leave'); const now = new Date(); const author = clean(req.adminSession?.email).toLowerCase();
      const result = await collection.updateOne({ employeeId, active: true, 'caseLogs.id': req.params.logId }, { $set: { 'caseLogs.$.date': date, 'caseLogs.$.description': description, 'caseLogs.$.updatedAt': now, 'caseLogs.$.updatedBy': author, updatedAt: now, updatedBy: author } });
      if (!result.matchedCount) return res.status(404).json({ error: 'Case log entry not found.' }); return res.json({ success: true });
    } catch (error) { console.error('Unable to update Medical Leave log:', error); return res.status(500).json({ error: 'The case log could not be updated.' }); } finally { await client.close(); }
  });
  router.delete('/leaves/:employeeId/logs/:logId', async (req, res) => {
    const employeeId = req.params.employeeId; if (!ObjectId.isValid(employeeId)) return res.status(400).json({ error: 'Invalid employee.' });
    const client = createClient(); try {
      await client.connect(); const collection = client.db(databaseName).collection('employee_hr_leave'); const now = new Date(); const author = clean(req.adminSession?.email).toLowerCase();
      const result = await collection.updateOne({ employeeId, active: true }, { $pull: { caseLogs: { id: req.params.logId } }, $set: { updatedAt: now, updatedBy: author } });
      if (!result.matchedCount) return res.status(404).json({ error: 'Open leave case not found.' }); return res.json({ success: true });
    } catch (error) { console.error('Unable to remove Medical Leave log:', error); return res.status(500).json({ error: 'The case log could not be removed.' }); } finally { await client.close(); }
  });

  router.put('/leaves/:employeeId/close', async (req, res) => {
    const employeeId = req.params.employeeId; const action = clean(req.body?.action || 'request').toLowerCase();
    if (!ObjectId.isValid(employeeId) || !['request', 'approve'].includes(action)) return res.status(400).json({ error: 'Invalid Medical Leave close action.' });
    const client = createClient(); try {
      await client.connect(); const db = client.db(databaseName); const employee = await db.collection('employees').findOne({ _id: new ObjectId(employeeId) }); const collection = db.collection('employee_hr_leave'); const record = await collection.findOne({ employeeId, active: true });
      if (!employee || !record) return res.status(404).json({ error: 'Open leave case not found.' });
      const terminated = /^terminated$/i.test(clean(employee['Position Status'])) || Boolean(clean(employee['Termination Date'])); const returnedActive = /^active$/i.test(clean(employee['Position Status']));
      const now = new Date(); const closedBy = clean(req.adminSession?.email).toLowerCase();
      if (action === 'approve' && closedBy !== finalReviewerEmail) return res.status(403).json({ error: 'Only Myra can give Case Close Final Approval.' });
      if (!terminated && !returnedActive) return res.status(400).json({ error: 'Change Company App Status to Active or terminate the employee before requesting case closure.' });
      if (!terminated && (!record.actualReturnDate || !record.firstPayrollAfterLeaveDate)) return res.status(400).json({ error: 'Return to Work Date and First Payroll Date After Leave Ended are required before requesting case closure.' });
      if (action === 'request') {
        await collection.updateOne({ _id: record._id }, { $set: { closeRequestedAt: now, closeRequestedBy: closedBy, updatedAt: now, updatedBy: closedBy } });
        return res.json({ success: true, closeRequestedAt: now, closeRequestedBy: closedBy });
      }
      if (!record.closeRequestedAt) return res.status(400).json({ error: 'An admin close request is required before final approval.' });
      await collection.updateOne({ _id: record._id }, { $set: { active: false, caseStatus: 'Closed', closedAt: now, closedBy, closeReason: terminated ? 'Employee terminated in Company App' : 'Employee returned to work and case closure approved', employeeSnapshot: employee, updatedAt: now, updatedBy: closedBy } });
      return res.json({ success: true, closedAt: now });
    } catch (error) { console.error('Unable to close Medical Leave case:', error); return res.status(500).json({ error: 'The Medical Leave case could not be closed.' }); } finally { await client.close(); }
  });

  function medicalLeaveReportFilter(req) {
    const employeeName = clean(req.query.employeeName).toLowerCase();
    const leaveStartedFrom = clean(req.query.leaveStartedFrom);
    const leaveStartedTo = clean(req.query.leaveStartedTo);
    const error = (leaveStartedFrom && !validDate(leaveStartedFrom))
      || (leaveStartedTo && !validDate(leaveStartedTo))
      || (leaveStartedFrom && leaveStartedTo && leaveStartedFrom > leaveStartedTo)
      ? 'Select a valid Leave Started Date From and To.'
      : '';
    const matches = (record, employee) => {
      const name = [clean(employee?.['First Name']), clean(employee?.['Last Name'])].filter(Boolean).join(' ').toLowerCase();
      const start = clean(record.leaveStartedAt).slice(0, 10);
      if (employeeName && !name.includes(employeeName)) return false;
      if (leaveStartedFrom && (!start || start < leaveStartedFrom)) return false;
      if (leaveStartedTo && (!start || start > leaveStartedTo)) return false;
      return true;
    };
    return { error, matches };
  }

  router.get('/leaves/reports/history.xlsx', async (req, res) => {
    const reportFilter = medicalLeaveReportFilter(req);
    if (reportFilter.error) return res.status(400).json({ error: reportFilter.error });
    const client = createClient(); try {
      await client.connect(); const db = client.db(databaseName); let records = await db.collection('employee_hr_leave').find({}).sort({ leaveStartedAt: 1, createdAt: 1 }).toArray();
      const ids = [...new Set(records.map(record => clean(record.employeeId)).filter(value => ObjectId.isValid(value)))]; const employees = ids.length ? await db.collection('employees').find({ _id: { $in: ids.map(id => new ObjectId(id)) } }).toArray() : []; const byId = new Map(employees.map(employee => [String(employee._id), employee]));
      records = records.filter(record => reportFilter.matches(record, byId.get(clean(record.employeeId)) || record.employeeSnapshot || {}));
      const workbook = new ExcelJS.Workbook(); const sheet = workbook.addWorksheet('Leave History');
      sheet.columns = [{ header: 'Employee', key: 'employee', width: 28 }, { header: 'Email', key: 'email', width: 32 }, { header: 'Company App Status', key: 'status', width: 22 }, { header: 'Case Status', key: 'caseStatus', width: 18 }, { header: 'Leave Start Date', key: 'start', width: 18 }, { header: 'Anticipated Return Date', key: 'anticipated', width: 24 }, { header: 'Actual Return to Work Date', key: 'actual', width: 26 }, { header: 'STD Approved Starting Date', key: 'payrollStart', width: 26 }, { header: 'STD Approved Ending Date', key: 'payrollEnd', width: 25 }, { header: 'First Payroll Date After Leave Ended', key: 'firstPayrollAfterLeave', width: 34 }, { header: 'Insurance Status', key: 'insurance', width: 24 }, { header: 'Insurance End Date', key: 'insuranceEnd', width: 22 }, { header: 'Close Requested At', key: 'closeRequestedAt', width: 24 }, { header: 'Close Requested By', key: 'closeRequestedBy', width: 30 }, { header: 'Final Approved / Closed At', key: 'closedAt', width: 28 }, { header: 'Final Approved / Closed By', key: 'closedBy', width: 30 }];
      records.forEach(record => { const employee = byId.get(clean(record.employeeId)) || record.employeeSnapshot || {}; const insuranceStatus = clean(record.insuranceStatus); sheet.addRow({ employee: [clean(employee['First Name']), clean(employee['Last Name'])].filter(Boolean).join(' '), email: clean(employee.Email), status: clean(employee['Position Status']), caseStatus: record.active === true ? 'Open' : 'Closed', start: record.leaveStartedAt || '', anticipated: clean(record.anticipatedReturnDate), actual: clean(record.actualReturnDate), payrollStart: clean(record.payrollStartDate), payrollEnd: clean(record.payrollEndDate), firstPayrollAfterLeave: clean(record.firstPayrollAfterLeaveDate), insurance: insuranceStatus === 'not_eligible' ? 'Not Eligible' : insuranceStatus === 'cobra' ? 'Ended/COBRA' : insuranceStatus === 'ongoing' ? 'Ongoing' : insuranceStatus, insuranceEnd: clean(record.insuranceEndDate), closeRequestedAt: record.closeRequestedAt || '', closeRequestedBy: clean(record.closeRequestedBy), closedAt: record.closedAt || '', closedBy: clean(record.closedBy) }); });
      const trackerSheet = workbook.addWorksheet('Medical File Tracker History');
      trackerSheet.columns = [{ header: 'Employee', key: 'employee', width: 28 }, { header: 'Email', key: 'email', width: 32 }, { header: 'Leave Start Date', key: 'start', width: 20 }, { header: 'Case Status', key: 'caseStatus', width: 18 }, { header: 'Checklist Item', key: 'item', width: 38 }, { header: 'Response', key: 'response', width: 22 }, { header: 'Comments', key: 'comments', width: 48 }, { header: 'File Check Status', key: 'trackerStatus', width: 24 }, { header: 'Checked By', key: 'checkedBy', width: 30 }, { header: 'Checked At', key: 'checkedAt', width: 22 }];
      const currentMedicalCatalog = await getMedicalTrackerCatalog(db, true);
      records.forEach(record => { const employee = byId.get(clean(record.employeeId)) || record.employeeSnapshot || {}; const tracker = record.medicalFileTracker || {}; const fields = tracker.fieldsSnapshot?.length ? tracker.fieldsSnapshot : currentMedicalCatalog; const base = { employee: [clean(employee['First Name']), clean(employee['Last Name'])].filter(Boolean).join(' '), email: clean(employee.Email), start: record.leaveStartedAt || '', caseStatus: record.active === true ? 'Open' : 'Closed', comments: clean(tracker.comments), trackerStatus: tracker.checkedAt ? 'File Checked' : 'In Progress', checkedBy: clean(tracker.checkedBy), checkedAt: tracker.checkedAt || '' }; if (fields.length) fields.forEach(field => trackerSheet.addRow({ ...base, item: clean(field.label), response: clean(tracker.responses?.[field.id]) || 'Not Completed' })); else trackerSheet.addRow({ ...base, item: 'No checklist items', response: 'Not Completed' }); });
      const logSheet = workbook.addWorksheet('Leave Case Logs');
      logSheet.columns = [{ header: 'Employee', key: 'employee', width: 28 }, { header: 'Email', key: 'email', width: 32 }, { header: 'Leave Start Date', key: 'start', width: 20 }, { header: 'Case Status', key: 'caseStatus', width: 18 }, { header: 'Log Date', key: 'logDate', width: 18 }, { header: 'Description', key: 'description', width: 60 }, { header: 'Created By', key: 'createdBy', width: 30 }, { header: 'Updated By', key: 'updatedBy', width: 30 }];
      records.forEach(record => {
        const employee = byId.get(clean(record.employeeId)) || record.employeeSnapshot || {}; const logs = Array.isArray(record.caseLogs) ? record.caseLogs : [];
        const base = { employee: [clean(employee['First Name']), clean(employee['Last Name'])].filter(Boolean).join(' '), email: clean(employee.Email), start: record.leaveStartedAt || '', caseStatus: record.active === true ? 'Open' : 'Closed' };
        if (logs.length) logs.forEach(log => logSheet.addRow({ ...base, logDate: clean(log.date), description: clean(log.description), createdBy: clean(log.createdBy), updatedBy: clean(log.updatedBy) }));
        else logSheet.addRow({ ...base, logDate: '', description: 'No log entries', createdBy: '', updatedBy: '' });
      });
      styleReportSheet(sheet); styleReportSheet(trackerSheet); styleReportSheet(logSheet); return await sendWorkbook(res, workbook, `Medical_Leave_Current_and_History_${new Date().toISOString().slice(0,10)}.xlsx`);
    } catch (error) { console.error('Unable to create Medical Leave history report:', error); return res.status(500).json({ error: 'Medical Leave history report could not be created.' }); } finally { await client.close(); }
  });

  router.get('/leaves/reports/file-check.xlsx', async (req, res) => {
    const reportFilter = medicalLeaveReportFilter(req);
    if (reportFilter.error) return res.status(400).json({ error: reportFilter.error });
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      let records = await db.collection('employee_hr_leave').find({}).sort({ leaveStartedAt: 1, createdAt: 1 }).toArray();
      const ids = [...new Set(records.map(record => clean(record.employeeId)).filter(value => ObjectId.isValid(value)))];
      const employees = ids.length
        ? await db.collection('employees').find({ _id: { $in: ids.map(id => new ObjectId(id)) } }).toArray()
        : [];
      const byId = new Map(employees.map(employee => [String(employee._id), employee]));
      records = records.filter(record => reportFilter.matches(record, byId.get(clean(record.employeeId)) || record.employeeSnapshot || {}));
      const currentCatalog = await getMedicalTrackerCatalog(db, true);
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Medical File Check Status');
      sheet.columns = [
        { header: 'Employee', key: 'employee', width: 28 },
        { header: 'Email', key: 'email', width: 32 },
        { header: 'Department', key: 'department', width: 26 },
        { header: 'Job Title', key: 'jobTitle', width: 28 },
        { header: 'Location', key: 'location', width: 22 },
        { header: 'Leave Start Date', key: 'start', width: 20 },
        { header: 'Case Status', key: 'caseStatus', width: 18 },
        { header: 'Medical File Check Item', key: 'item', width: 40 },
        { header: 'Response', key: 'response', width: 22 },
        { header: 'Admin Comments', key: 'comments', width: 48 },
        { header: 'File Check Status', key: 'trackerStatus', width: 24 },
        { header: 'Checked By', key: 'checkedBy', width: 30 },
        { header: 'Checked At', key: 'checkedAt', width: 22 },
      ];
      records.forEach(record => {
        const employee = byId.get(clean(record.employeeId)) || record.employeeSnapshot || {};
        const tracker = record.medicalFileTracker || {};
        const fields = tracker.fieldsSnapshot?.length ? tracker.fieldsSnapshot : currentCatalog;
        const base = {
          employee: [clean(employee['First Name']), clean(employee['Last Name'])].filter(Boolean).join(' '),
          email: clean(employee.Email),
          department: clean(employee['Home Department']),
          jobTitle: clean(employee['Job Title']),
          location: clean(employee.Location),
          start: record.leaveStartedAt || '',
          caseStatus: record.active === true ? 'Open' : 'Closed',
          comments: clean(tracker.comments),
          trackerStatus: tracker.checkedAt ? 'File Checked' : 'File Check Required',
          checkedBy: clean(tracker.checkedBy),
          checkedAt: tracker.checkedAt || '',
        };
        if (fields.length) {
          fields.forEach(field => sheet.addRow({
            ...base,
            item: clean(field.label),
            response: clean(tracker.responses?.[field.id]) || 'Not Completed',
          }));
        } else {
          sheet.addRow({ ...base, item: 'No checklist items', response: 'Not Completed' });
        }
      });
      styleReportSheet(sheet);
      return await sendWorkbook(res, workbook, `Medical_Leave_File_Check_Status_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (error) {
      console.error('Unable to create Medical File Check report:', error);
      return res.status(500).json({ error: 'Medical File Check report could not be created.' });
    } finally {
      await client.close();
    }
  });

  const employmentTrackingSelections = (record = {}) => {
    const requested = record.requestedTracking || {};
    return {
      payroll: requested.payroll === true || (!record.requestedTracking && record.tasks?.payroll?.required === true),
      insurance: requested.insurance === true || (!record.requestedTracking && record.tasks?.insurance?.required === true),
      retirement: requested.retirement === true || (!record.requestedTracking && record.tasks?.retirement?.required === true),
    };
  };
  const employmentChangeSummary = (record = {}) => {
    const details = (record.changes || []).map(change => `${clean(change.field)}: ${clean(change.from)} -> ${clean(change.to)}`);
    const requested = employmentTrackingSelections(record);
    if (requested.payroll) details.push('Payroll Change Requested');
    if (requested.insurance) details.push('Insurance Change Requested');
    if (requested.retirement) details.push('401(k) Change Requested');
    return details.join('; ');
  };

  router.get('/employment-changes', async (_req, res) => {
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const novemberBackfill = await ensureNovemberSalaryEmploymentChanges(db);
      if (novemberBackfill.inserted || novemberBackfill.updated || novemberBackfill.employeesNotFound.length) console.info('November 1 salary Employment Change reconciliation:', novemberBackfill);
      await syncOpenEmploymentChangeTrackers(db);
      const records = await db.collection('employee_hr_employment_change')
        .find({}).sort({ effectiveDate: 1, createdAt: 1 }).toArray();
      // Terminated employees move to the Termination workspace. Keep their
      // Employment Change records in the database so historical reports remain
      // complete, but do not return them to the active daily-work page.
      const employees = await db.collection('employees').find({}, { projection: { _id: 1, 'Pay Category': 1, 'Position Status': 1, 'Termination Date': 1 } }).toArray();
      const employeesById = new Map(employees.map(employee => [String(employee._id), employee]));
      const terminatedEmployeeIds = new Set(employees.filter(employee => /^terminated$/i.test(clean(employee['Position Status'])) || Boolean(clean(employee['Termination Date']))).map(employee => String(employee._id)));
      return res.json(records.filter(record => !terminatedEmployeeIds.has(clean(record.employeeId))).map(record => ({
        id: String(record._id), employeeId: clean(record.employeeId), employeeName: clean(record.employeeName),
        employeeEmail: clean(record.employeeEmail), payCategory: clean(employeesById.get(clean(record.employeeId))?.['Pay Category']) || clean(record.payCategory), effectiveDate: clean(record.effectiveDate), reason: clean(record.reason),
        employeeFolderUrl: clean(record.employeeFolderUrl), followUpIssues: record.followUpIssues === true,
        followUpNotes: clean(record.followUpNotes), followUpUntil: clean(record.followUpUntil),
        changes: Array.isArray(record.changes) ? record.changes : [], requestedTracking: employmentTrackingSelections(record), tasks: { ...(record.tasks || {}), followUp: record.tasks?.followUp || record.tasks?.other || {} },
        createdAt: record.createdAt || null, createdBy: clean(record.createdBy),
      })));
    } catch (error) {
      console.error('Unable to load employment changes:', error);
      return res.status(500).json({ error: 'Employment Change records could not be loaded.' });
    } finally { await client.close(); }
  });

  router.get('/employment-changes/reports/tasks.xlsx', async (req, res) => {
    const reportFilter = employmentChangeReportFilter(req);
    if (reportFilter.error) return res.status(400).json({ error: reportFilter.error });
    const client = createClient();
    try {
      await client.connect();
      const records = (await client.db(databaseName).collection('employee_hr_employment_change').find({}).sort({ effectiveDate: 1, createdAt: 1 }).toArray()).filter(reportFilter.matches);
      const workbook = new ExcelJS.Workbook(); const sheet = workbook.addWorksheet('Employment Change Tasks');
      sheet.columns = [
        { header: 'Employee', key: 'employee', width: 28 }, { header: 'Email', key: 'email', width: 32 },
        { header: 'Change Effective Date', key: 'effectiveDate', width: 22 }, { header: 'Information Changed', key: 'changes', width: 55 },
        { header: 'Task', key: 'task', width: 28 }, { header: 'Task Date', key: 'taskDate', width: 18 },
        { header: 'Status', key: 'status', width: 28 }, { header: 'Checked By', key: 'checkedBy', width: 30 },
        { header: 'Final Reviewed By', key: 'finalBy', width: 30 }, { header: 'Follow-up Notes', key: 'notes', width: 45 },
      ];
      const status = (task = {}, finalRequired = false) => finalRequired
        ? task.finalReviewedAt ? 'Finished' : task.checkedAt ? 'In Process - Final Review Needed' : 'Unfinished'
        : (task.checkedAt || task.completedAt) ? 'Finished' : 'Unfinished';
      records.forEach(record => {
        const base = { employee: clean(record.employeeName), email: clean(record.employeeEmail), effectiveDate: clean(record.effectiveDate), changes: employmentChangeSummary(record) };
        const add = (task, taskDate, value = {}, finalRequired = false, notes = '') => sheet.addRow({ ...base, task, taskDate: clean(taskDate), status: status(value, finalRequired), checkedBy: clean(value.checkedBy || value.completedBy), finalBy: clean(value.finalReviewedBy), notes });
        add('Employee File Backup', record.effectiveDate, record.tasks?.file || {}, true);
        if (record.tasks?.payroll?.applicable === true) add("New Payroll's Payroll Date", record.tasks.payroll.actionDate, record.tasks.payroll, true);
        if (record.followUpIssues === true) add('Follow-up Issues', record.followUpUntil, record.tasks?.followUp || record.tasks?.other || {}, true, clean(record.followUpNotes));
        if (record.tasks?.insurance?.applicable === true) add('Insurance Change', record.tasks.insurance.actionDate, record.tasks.insurance);
        if (record.tasks?.retirement?.applicable === true) add('401(k) Change', record.tasks.retirement.actionDate, record.tasks.retirement);
      });
      styleReportSheet(sheet); return await sendWorkbook(res, workbook, `Employment_Change_All_Tasks_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (error) { console.error('Unable to create Employment Change task report:', error); return res.status(500).json({ error: 'The Employment Change task report could not be created.' }); } finally { await client.close(); }
  });

  router.put('/employment-changes/:id/tasks/:task', async (req, res) => {
    const { id, task } = req.params;
    if (!ObjectId.isValid(id) || !['payroll', 'insurance', 'retirement', 'other'].includes(task)) return res.status(400).json({ error: 'Invalid employment change task.' });
    const client = createClient();
    try {
      await client.connect();
      const collection = client.db(databaseName).collection('employee_hr_employment_change');
      const record = await collection.findOne({ _id: new ObjectId(id) });
      if (!record?.tasks?.[task]?.required) return res.status(400).json({ error: 'This task is not required.' });
      const completedAt = new Date(); const completedBy = clean(req.adminSession?.email).toLowerCase();
      await collection.updateOne({ _id: record._id }, { $set: { [`tasks.${task}.completedAt`]: completedAt, [`tasks.${task}.completedBy`]: completedBy, updatedAt: completedAt } });
      return res.json({ completedAt, completedBy });
    } catch (error) {
      console.error('Unable to complete employment change task:', error);
      return res.status(500).json({ error: 'The employment change task could not be completed.' });
    } finally { await client.close(); }
  });

  const employmentTrackerCollection = 'hr_employment_change_file_tracker_fields';
  const defaultEmploymentTrackerFields = [
    { id: 'employeeFolderUpdated', label: 'Employee Folder Updated', options: ['Yes', 'No'], order: 0, active: true },
  ];
  async function ensureEmploymentTrackerCatalog(db) {
    const collection = db.collection(employmentTrackerCollection);
    if (await collection.countDocuments({}) === 0) await collection.insertMany(defaultEmploymentTrackerFields);
    return collection;
  }
  async function getEmploymentTrackerCatalog(db, includeInactive = false) {
    const collection = await ensureEmploymentTrackerCatalog(db);
    const fields = await collection.find({ deleted: { $ne: true } }).sort({ order: 1, label: 1 }).toArray();
    return fields.map(({ _id, ...field }) => field).filter(field => includeInactive || field.active);
  }

  async function syncOpenEmploymentChangeTrackers(db) {
    const catalog = await getEmploymentTrackerCatalog(db);
    const records = (await db.collection('employee_hr_employment_change').find({ 'tasks.file.finalReviewedAt': { $in: [null, ''] } }).toArray()).filter(record => !trackerCatalogMatches(record.tasks?.file?.tracker, catalog));
    if (!records.length) return;
    await db.collection('employee_hr_employment_change').bulkWrite(records.map(record => {
      const fileTask = record.tasks?.file || {};
      return { updateOne: { filter: { _id: record._id }, update: { $set: { 'tasks.file': { ...fileTask, tracker: trackerForCatalog(fileTask.tracker, catalog), checkedAt: null, checkedBy: '', finalReviewedAt: null, finalReviewedBy: '' } } } } };
    }));
  }

  router.get('/employment-change-file-tracker-fields', async (req, res) => {
    const client = createClient();
    try { await client.connect(); return res.json({ fields: await getEmploymentTrackerCatalog(client.db(databaseName), req.query.includeInactive === 'true') }); }
    catch (error) { console.error('Unable to load Employment Change File Tracker fields:', error); return res.status(500).json({ error: 'Employment Change File Tracker settings could not be loaded.' }); }
    finally { await client.close(); }
  });
  router.post('/employment-change-file-tracker-fields', async (req, res) => {
    const client = createClient();
    try {
      const result = sanitizeTrackerCatalogField({ ...req.body, id: crypto.randomUUID() }); if (result.error) return res.status(400).json({ error: result.error });
      await client.connect(); const db = client.db(databaseName); const collection = await ensureEmploymentTrackerCatalog(db); result.field.order = await collection.countDocuments({});
      await collection.insertOne({ ...result.field, createdAt: new Date(), createdBy: req.adminSession?.email || null }); await syncOpenEmploymentChangeTrackers(db); return res.status(201).json({ field: result.field });
    } catch (error) { console.error('Unable to add Employment Change tracker field:', error); return res.status(500).json({ error: 'The checklist item could not be added.' }); }
    finally { await client.close(); }
  });
  router.put('/employment-change-file-tracker-fields/:fieldId', async (req, res) => {
    const client = createClient();
    try {
      await client.connect(); const db = client.db(databaseName); const collection = await ensureEmploymentTrackerCatalog(db); const existing = await collection.findOne({ id: req.params.fieldId });
      if (!existing) return res.status(404).json({ error: 'Checklist item not found.' }); const result = sanitizeTrackerCatalogField(req.body, existing); if (result.error) return res.status(400).json({ error: result.error });
      await collection.updateOne({ id: existing.id }, { $set: { ...result.field, updatedAt: new Date(), updatedBy: req.adminSession?.email || null } }); await syncOpenEmploymentChangeTrackers(db); return res.json({ field: result.field });
    } catch (error) { console.error('Unable to update Employment Change tracker field:', error); return res.status(500).json({ error: 'The checklist item could not be updated.' }); }
    finally { await client.close(); }
  });
  router.delete('/employment-change-file-tracker-fields/:fieldId', async (req, res) => {
    const client = createClient();
    try {
      await client.connect(); const db = client.db(databaseName); const collection = await ensureEmploymentTrackerCatalog(db); const existing = await collection.findOne({ id: req.params.fieldId, deleted: { $ne: true } });
      if (!existing) return res.status(404).json({ error: 'Checklist item not found.' }); await collection.updateOne({ id: existing.id }, { $set: { deleted: true, deletedAt: new Date(), deletedBy: req.adminSession?.email || null } }); await syncOpenEmploymentChangeTrackers(db); return res.json({ success: true });
    } catch (error) { console.error('Unable to delete Employment Change tracker field:', error); return res.status(500).json({ error: 'The checklist item could not be deleted.' }); }
    finally { await client.close(); }
  });
  function employmentChangeReportFilter(req) {
    const employeeName = clean(req.query.employeeName).toLowerCase();
    const effectiveDateFrom = clean(req.query.effectiveDateFrom);
    const effectiveDateTo = clean(req.query.effectiveDateTo);
    const error = (effectiveDateFrom && !validDate(effectiveDateFrom))
      || (effectiveDateTo && !validDate(effectiveDateTo))
      || (effectiveDateFrom && effectiveDateTo && effectiveDateFrom > effectiveDateTo)
      ? 'Select a valid Change Effective Date From and To.'
      : '';
    const matches = record => {
      const name = clean(record.employeeName).toLowerCase();
      const rawEffectiveDate = clean(record.effectiveDate);
      const isoMatch = rawEffectiveDate.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
      const usMatch = rawEffectiveDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      const normalizedIsoYear = isoMatch && Number(isoMatch[1]) < 100
        ? String(2000 + Number(isoMatch[1]))
        : isoMatch?.[1];
      let effectiveDate = isoMatch
        ? `${normalizedIsoYear}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`
        : usMatch
          ? `${usMatch[3]}-${usMatch[1].padStart(2, '0')}-${usMatch[2].padStart(2, '0')}`
          : '';
      if (!effectiveDate && rawEffectiveDate) {
        const parsed = new Date(rawEffectiveDate);
        if (!Number.isNaN(parsed.getTime())) {
          const year = parsed.getFullYear();
          const month = String(parsed.getMonth() + 1).padStart(2, '0');
          const day = String(parsed.getDate()).padStart(2, '0');
          effectiveDate = `${year}-${month}-${day}`;
        }
      }
      if (employeeName && !name.includes(employeeName)) return false;
      if (effectiveDateFrom && (!effectiveDate || effectiveDate < effectiveDateFrom)) return false;
      if (effectiveDateTo && (!effectiveDate || effectiveDate > effectiveDateTo)) return false;
      return true;
    };
    return { error, matches };
  }

  router.get('/employment-changes/reports/file-check.xlsx', async (req, res) => {
    const reportFilter = employmentChangeReportFilter(req);
    if (reportFilter.error) return res.status(400).json({ error: reportFilter.error });
    const client = createClient();
    try {
      await client.connect(); const db = client.db(databaseName); const records = (await db.collection('employee_hr_employment_change').find({}).sort({ createdAt: 1 }).toArray()).filter(reportFilter.matches);
      const currentCatalog = await getEmploymentTrackerCatalog(db, true); const workbook = new ExcelJS.Workbook(); const sheet = workbook.addWorksheet('Employment Change File Check');
      sheet.columns = [
        { header: 'Employee', key: 'employee', width: 28 }, { header: 'Email', key: 'email', width: 32 }, { header: 'Change Effective Date', key: 'effectiveDate', width: 22 },
        { header: 'Information Changed', key: 'changes', width: 55 }, { header: 'File Check Item', key: 'item', width: 36 }, { header: 'Response', key: 'response', width: 22 },
        { header: 'Comments', key: 'comments', width: 45 }, { header: 'File Check Status', key: 'status', width: 24 }, { header: 'Admin Checked By', key: 'checkedBy', width: 30 },
        { header: 'Admin Checked At', key: 'checkedAt', width: 22 }, { header: 'Final Reviewed By', key: 'finalBy', width: 30 }, { header: 'Final Reviewed At', key: 'finalAt', width: 22 },
      ];
      records.forEach(record => {
        const task = record.tasks?.file || {}; const tracker = task.tracker || {}; const fields = tracker.fieldsSnapshot?.length ? tracker.fieldsSnapshot : currentCatalog;
        const base = { employee: clean(record.employeeName), email: clean(record.employeeEmail), effectiveDate: clean(record.effectiveDate), changes: employmentChangeSummary(record), comments: clean(tracker.comments), status: task.finalReviewedAt ? 'Final Reviewed' : task.checkedAt ? 'Admin Checked - Final Review Needed' : 'File Check Required', checkedBy: clean(task.checkedBy), checkedAt: task.checkedAt || '', finalBy: clean(task.finalReviewedBy), finalAt: task.finalReviewedAt || '' };
        if (fields.length) fields.forEach(field => sheet.addRow({ ...base, item: clean(field.label), response: clean(tracker.responses?.[field.id]) || 'Not Completed' }));
        else sheet.addRow({ ...base, item: 'No checklist items', response: 'Not Completed' });
      });
      styleReportSheet(sheet); return await sendWorkbook(res, workbook, `Employment_Change_File_Check_Status_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (error) { console.error('Unable to create Employment Change File Check report:', error); return res.status(500).json({ error: 'The Employment Change File Check report could not be created.' }); }
    finally { await client.close(); }
  });
  router.put('/employment-changes/:id/file-tracker', async (req, res) => {
    const { id } = req.params; if (!ObjectId.isValid(id)) return res.status(400).json({ error: 'Invalid employment change.' });
    const action = clean(req.body?.action || 'save').toLowerCase(); const client = createClient();
    try {
      await client.connect(); const db = client.db(databaseName); const collection = db.collection('employee_hr_employment_change'); const record = await collection.findOne({ _id: new ObjectId(id) });
      if (!record) return res.status(404).json({ error: 'Employment change not found.' }); if (record.tasks?.file?.finalReviewedAt) return res.status(409).json({ error: 'This File Tracker has received final review and is locked.' });
      const catalog = record.tasks?.file?.tracker?.fieldsSnapshot || await getEmploymentTrackerCatalog(db); const tracker = sanitizeFileTracker(req.body?.tracker || {}, catalog); const reviewer = clean(req.adminSession?.email).toLowerCase();
      if (action === 'check' && !fileTrackerComplete(tracker, catalog)) return res.status(400).json({ error: 'Complete every Employment Change File Tracker item before File Check.' });
      const now = new Date(); const fileTask = { ...(record.tasks?.file || {}), required: true, tracker: { ...tracker, fieldsSnapshot: catalog, updatedAt: now, updatedBy: reviewer }, checkedAt: action === 'check' ? now : null, checkedBy: action === 'check' ? reviewer : '', finalReviewedAt: null, finalReviewedBy: '' };
      await collection.updateOne({ _id: record._id }, { $set: { 'tasks.file': fileTask, updatedAt: now, updatedBy: reviewer } }); return res.json({ file: fileTask });
    } catch (error) { console.error('Unable to save Employment Change File Tracker:', error); return res.status(500).json({ error: 'The Employment Change File Tracker could not be saved.' }); }
    finally { await client.close(); }
  });

  router.put('/employment-changes/:id/details', async (req, res) => {
    const { id } = req.params;
    const values = {
      effectiveDate: clean(req.body?.effectiveDate), reason: clean(req.body?.reason), employeeFolderUrl: clean(req.body?.employeeFolderUrl),
      payrollApplicable: req.body?.payrollApplicable === true, payrollActionDate: clean(req.body?.payrollActionDate),
      insuranceApplicable: req.body?.insuranceApplicable === true, insuranceActionDate: clean(req.body?.insuranceActionDate),
      retirementApplicable: req.body?.retirementApplicable === true, retirementActionDate: clean(req.body?.retirementActionDate),
      followUpIssues: req.body?.followUpIssues === true, followUpNotes: clean(req.body?.followUpNotes), followUpUntil: clean(req.body?.followUpUntil),
    };
    if (!ObjectId.isValid(id)) return res.status(400).json({ error: 'Invalid employment change.' });
    if (!values.effectiveDate || !validDate(values.effectiveDate)) return res.status(400).json({ error: 'Change Effective Date is required.' });
    if (!values.reason) return res.status(400).json({ error: 'Change Reason / Notes are required.' });
    if (values.employeeFolderUrl && !/^https:\/\//i.test(values.employeeFolderUrl)) return res.status(400).json({ error: 'Employee Folder Link must use a secure https:// link when provided.' });
    if (values.payrollApplicable && (!values.payrollActionDate || !validDate(values.payrollActionDate))) return res.status(400).json({ error: 'New Payroll Change Date is required when applicable.' });
    if (values.insuranceApplicable && (!values.insuranceActionDate || !validDate(values.insuranceActionDate))) return res.status(400).json({ error: 'Insurance Change Date is required when applicable.' });
    if (values.retirementApplicable && (!values.retirementActionDate || !validDate(values.retirementActionDate))) return res.status(400).json({ error: '401(k) Change Date is required when applicable.' });
    if (values.followUpIssues && (!values.followUpUntil || !validDate(values.followUpUntil) || !values.followUpNotes)) return res.status(400).json({ error: 'Follow-up Until and Follow-up Notes are required when follow-up issues exist.' });
    const client = createClient();
    try {
      await client.connect(); const updatedAt = new Date(); const updatedBy = clean(req.adminSession?.email).toLowerCase();
      const db = client.db(databaseName); const collection = db.collection('employee_hr_employment_change'); const existing = await collection.findOne({ _id: new ObjectId(id) });
      if (!existing) return res.status(404).json({ error: 'Employment change not found.' });
      const set = {
        effectiveDate: values.effectiveDate, reason: values.reason, employeeFolderUrl: values.employeeFolderUrl,
        followUpIssues: values.followUpIssues, followUpNotes: values.followUpIssues ? values.followUpNotes : '', followUpUntil: values.followUpIssues ? values.followUpUntil : '',
        'tasks.file.required': existing.historicalBackfill === true ? false : true,
        'tasks.payroll.required': values.payrollApplicable, 'tasks.payroll.applicable': values.payrollApplicable, 'tasks.payroll.actionDate': values.payrollApplicable ? values.payrollActionDate : '',
        'tasks.insurance.required': values.insuranceApplicable, 'tasks.insurance.applicable': values.insuranceApplicable, 'tasks.insurance.actionDate': values.insuranceApplicable ? values.insuranceActionDate : '',
        'tasks.retirement.required': values.retirementApplicable, 'tasks.retirement.applicable': values.retirementApplicable, 'tasks.retirement.actionDate': values.retirementApplicable ? values.retirementActionDate : '',
        'tasks.followUp.required': values.followUpIssues, updatedAt, updatedBy,
      };
      const unset = {};
      const reset = (task, fields) => fields.forEach(field => { unset[`tasks.${task}.${field}`] = ''; });
      if (clean(existing.employeeFolderUrl) !== values.employeeFolderUrl) reset('file', ['checkedAt', 'checkedBy', 'finalReviewedAt', 'finalReviewedBy']);
      if (existing.tasks?.payroll?.applicable !== values.payrollApplicable || clean(existing.tasks?.payroll?.actionDate) !== values.payrollActionDate) reset('payroll', ['checkedAt', 'checkedBy', 'finalReviewedAt', 'finalReviewedBy', 'completedAt', 'completedBy']);
      if (existing.tasks?.insurance?.applicable !== values.insuranceApplicable || clean(existing.tasks?.insurance?.actionDate) !== values.insuranceActionDate) reset('insurance', ['checkedAt', 'checkedBy', 'completedAt', 'completedBy']);
      if (existing.tasks?.retirement?.applicable !== values.retirementApplicable || clean(existing.tasks?.retirement?.actionDate) !== values.retirementActionDate) reset('retirement', ['checkedAt', 'checkedBy', 'completedAt', 'completedBy']);
      if (existing.followUpIssues !== values.followUpIssues || clean(existing.followUpUntil) !== values.followUpUntil || clean(existing.followUpNotes) !== values.followUpNotes) reset('followUp', ['checkedAt', 'checkedBy', 'finalReviewedAt', 'finalReviewedBy']);
      const update = { $set: set }; if (Object.keys(unset).length) update.$unset = unset;
      const result = await collection.updateOne({ _id: existing._id }, update);
      if (!result.matchedCount) return res.status(404).json({ error: 'Employment change not found.' });
      await saveCurrentEmployeeFolderUrl(db, existing.employeeId, values.employeeFolderUrl, 'employment-change', updatedBy);
      return res.json({ ...values, updatedAt, updatedBy });
    } catch (error) {
      console.error('Unable to update employment change details:', error);
      return res.status(500).json({ error: 'Employment Change details could not be saved.' });
    } finally { await client.close(); }
  });

  router.put('/employment-changes/:id/checks', async (req, res) => {
    const { id } = req.params; const action = clean(req.body?.action).toLowerCase();
    const actions = {
      'file-check': ['file', 'checkedAt', 'checkedBy'], 'file-final': ['file', 'finalReviewedAt', 'finalReviewedBy'],
      'payroll-check': ['payroll', 'checkedAt', 'checkedBy'], 'payroll-final': ['payroll', 'finalReviewedAt', 'finalReviewedBy'],
      'followup-check': ['followUp', 'checkedAt', 'checkedBy'], 'followup-final': ['followUp', 'finalReviewedAt', 'finalReviewedBy'],
      'insurance-check': ['insurance', 'checkedAt', 'checkedBy'], 'retirement-check': ['retirement', 'checkedAt', 'checkedBy'],
    };
    if (!ObjectId.isValid(id) || !actions[action]) return res.status(400).json({ error: 'Invalid Employment Change action.' });
    const [task, dateField, byField] = actions[action]; const reviewer = clean(req.adminSession?.email).toLowerCase(); const finalAction = action.endsWith('-final');
    if (finalAction && reviewer !== finalReviewerEmail) return res.status(403).json({ error: 'Only the upper-level manager can perform final review.' });
    const client = createClient();
    try {
      await client.connect(); const collection = client.db(databaseName).collection('employee_hr_employment_change'); const record = await collection.findOne({ _id: new ObjectId(id) });
      if (!record) return res.status(404).json({ error: 'Employment change not found.' });
      if (!record.effectiveDate) return res.status(400).json({ error: 'Complete Employment Change Details first.' });
      if (!record.tasks?.[task]?.required) return res.status(400).json({ error: 'This task is not applicable.' });
      if (finalAction && !record.tasks?.[task]?.checkedAt) return res.status(400).json({ error: 'Admin Check must be completed before final review.' });
      const now = new Date(); await collection.updateOne({ _id: record._id }, { $set: { [`tasks.${task}.${dateField}`]: now, [`tasks.${task}.${byField}`]: reviewer, updatedAt: now, updatedBy: reviewer } });
      return res.json({ completedAt: now, completedBy: reviewer });
    } catch (error) { console.error('Unable to complete Employment Change check:', error); return res.status(500).json({ error: 'The Employment Change action could not be completed.' }); } finally { await client.close(); }
  });

  return router;
}

module.exports = { createHrPlatformRouter };
