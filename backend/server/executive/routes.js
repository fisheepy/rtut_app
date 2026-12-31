const express = require('express');
const ExcelJS = require('exceljs');
const { MongoClient, ServerApiVersion } = require('mongodb');
const { SALARY_EMPLOYEES } = require('../compensation/salaryEmployees');
const { HOURLY_EMPLOYEES } = require('../compensation/hourlyEmployees');
const { answerWithSmartAi } = require('./smartAi');
const {
  INJURY_PRODUCTION_START, annualOshaInjuries, easternDateKey, injuryDataReviewRecords,
  injuryDateKey, isInjuryDataLive, isOpenInjury, isOshaRecordable,
  monthlyInjuries, openInjuries,
} = require('./injuryReporting');
const TURNOVER_Q3_2026_EMPLOYEE_BASE = require('./turnoverQ3EmployeeBase.json');
const { findEmployeeMatches } = require('./employeeMatcher');
const { ensureNovemberSalaryEmploymentChanges } = require('../hrPlatform/novemberSalaryBackfill');
const AGE_ROSTER_2026 = require('./ageRoster2026.json');
const EMPLOYMENT_CHANGE_ARCHIVE_2026 = require('./employmentChangeArchive2026.json');
const SAFETY_PERFORMANCE_2026 = require('./safetyPerformance2026.json');
const { createAnnualSnapshotDocument, loadAnnualSnapshot, snapshotMeta, snapshotSection } = require('./annualSnapshots');
const { buildEarliestAcceptanceMap, resolveAppRegistrationDate } = require('../registrationDate');

const clean = value => value == null ? '' : String(value).trim();
const normalize = value => clean(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const employeeName = employee => [clean(employee['First Name']), clean(employee['Last Name'])].filter(Boolean).join(' ');
const CONFIRMED_PRE_EMPLOYMENT_CANCELLATIONS = new Set(['robert brooks', 'robert brooke']);
const EXCLUDED_TEST_EMPLOYEES = new Set(['yang yang', 'test1030 test1030']);
const isExcludedTestName = value => {
  const name = normalize(value);
  return EXCLUDED_TEST_EMPLOYEES.has(name) || name.split(' ').some(part => /^test\d*$/.test(part));
};
const isExcludedTestEmployee = employee => isExcludedTestName(employeeName(employee));
const isTerminated = employee => /^(terminated|inactive)$/i.test(clean(employee['Position Status'])) || Boolean(clean(employee['Termination Date']));
const money = value => Number.isFinite(Number(value)) ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(Number(value)) : '';
const dateOnly = value => {
  if (!value) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const text = clean(value);
  const iso = text.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString().slice(0, 10);
};
const employeeHireDate = employee => dateOnly(employee?.['Hire Date'] || employee?.['First Day']);
const easternMonthKey = () => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
  return `${parts.find(part => part.type === 'year')?.value}-${parts.find(part => part.type === 'month')?.value}`;
};
const previousMonthKey = monthKey => {
  const [year, month] = clean(monthKey).split('-').map(Number);
  if (!year || !month) return '';
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
};

// Keep every 2026 YTD turnover view on the same effective-date cutoff.
// Before year-end this is today's Eastern date; after year-end it remains
// frozen at December 31, 2026.
const turnover2026AsOf = (dateKey = easternDateKey()) => dateKey > '2026-12-31' ? '2026-12-31' : dateKey;
const shouldLoadAnnualSnapshot = (year, requestedVersion, dateKey = easternDateKey()) => {
  if (requestedVersion != null && requestedVersion !== '') return true;
  return dateKey > `${year}-12-31`;
};
const TURNOVER_Q3_2026 = [
  { location: 'Corporate', denominator: 23, voluntary: 1, involuntary: 0 },
  { location: 'Dearborn', denominator: 66, voluntary: 5, involuntary: 4 },
  { location: 'East Michigan', denominator: 13, voluntary: 0, involuntary: 0 },
  { location: 'Gaylord', denominator: 9, voluntary: 2, involuntary: 0 },
  { location: 'Grand Rapids', denominator: 39, voluntary: 4, involuntary: 1 },
  { location: 'Hudsonville', denominator: 31, voluntary: 2, involuntary: 1 },
  { location: 'Cleveland', denominator: 7, voluntary: 0, involuntary: 0 },
  { location: 'Warren', denominator: 25, voluntary: 2, involuntary: 1 },
  { location: 'West Michigan', denominator: 11, voluntary: 0, involuntary: 3 },
  { location: 'Wixom', denominator: 9, voluntary: 0, involuntary: 1 },
];
const TURNOVER_Q3_2026_INCLUDED_NAMES = new Set([
  'zachary ghadieh', 'sean matatall', 'harold tackett', 'gary melletat', 'sean cullen', 'tristen kuprienko',
  'rebecca murphy', 'kimberlee arnold', 'micah herin', 'cordell wyatt', 'david schoenherr', 'nathan alda',
  'joshua rapley', 'wala baha', 'jeffrey ouellette', 'taylor flamard', 'michael dewater', 'amanda weber',
  'timothy leys jr', 'tyler revard', 'robert bright', 'nathan woods', 'james ray mcfarland', 'matthew hough',
  'steven chapman ii', 'vincent lisowski', 'brian trombley',
].map(normalize));
const TURNOVER_Q3_2026_EXCLUDED_EMPLOYEES = {
  deceased: ['Dale Day'],
  retired: ['Daniel Savat', 'Kenneth Allen', 'Leslie Carder', 'Mark Duimstra'],
};
const TURNOVER_Q3_2026_EVENTS = [
  ['Zachary Ghadieh', 'Involuntary', 'Dearborn', 'Trailer Mechanic / Technician', '2026-04-27', '2026-08-06'],
  ['Sean Matatall', 'Involuntary', 'Dearborn', 'Trailer Mechanic / Technician', '2022-07-18', '2026-05-08'],
  ['Harold Tackett', 'Involuntary', 'Dearborn', 'Trailer Mechanic / Technician', '2010-05-04', '2026-08-31'],
  ['Gary Melletat', 'Involuntary', 'Dearborn', 'Service Writer', '2024-06-17', '2026-08-01'],
  ['Sean Cullen', 'Involuntary', 'Grand Rapids', 'Truck Upfit Specialist', '2013-11-18', '2026-04-11'],
  ['Tristen Kuprienko', 'Involuntary', 'Hudsonville', 'Apprentice Service Technician', '2025-08-27', '2026-05-30'],
  ['Rebecca Murphy', 'Involuntary', 'West Michigan', 'Title Processing Clerk', '2025-01-20', '2026-02-17'],
  ['Kimberlee Arnold', 'Involuntary', 'West Michigan', 'HR Business Partner - West Michigan', '2024-02-01', '2026-01-21'],
  ['Micah Herin', 'Involuntary', 'West Michigan', 'Territory Manager', '2024-12-09', '2026-01-21'],
  ['Cordell Wyatt', 'Involuntary', 'Wixom', 'Apprentice Service Technician', '2024-12-16', '2026-08-17'],
  ['David Schoenherr', 'Involuntary', 'Warren', 'General Manager', '2025-04-07', '2026-07-31'],
  ['Nathan Alda', 'Voluntary', 'Dearborn', 'Warehouse Associate', '2022-08-10', '2026-07-30'],
  ['Joshua Rapley', 'Voluntary', 'Dearborn', 'Inside Parts Sales', '2024-08-05', '2026-07-24'],
  ['Wala Baha', 'Voluntary', 'Dearborn', 'Trailer Mechanic / Technician', '2025-01-13', '2026-02-05'],
  ['Jeffrey Ouellette', 'Voluntary', 'Dearborn', 'Trailer Mechanic / Technician', '2023-07-31', '2026-02-21'],
  ['Taylor Flamard', 'Voluntary', 'Dearborn', 'Trailer Mechanic / Technician', '2025-04-28', '2026-06-20'],
  ['Michael Dewater', 'Voluntary', 'Gaylord', 'Warehouse Associate / Parts Driver', '2025-06-23', '2026-03-07'],
  ['Amanda Weber', 'Voluntary', 'Gaylord', 'Service Writer', '2024-01-31', '2026-06-20'],
  ['Timothy Leys Jr', 'Voluntary', 'Grand Rapids', 'Truck Upfit Specialist', '2021-03-01', '2026-01-16'],
  ['Tyler Revard', 'Voluntary', 'Grand Rapids', 'Project Specialist', '2025-01-27', '2026-07-07'],
  ['Robert Bright', 'Voluntary', 'Grand Rapids', 'Truck Upfit Specialist', '2026-06-15', '2026-07-27'],
  // Nathan Woods was rehired on 2026-10-26 after the prior employment cycle ended on 2026-02-06.
  ['Nathan Woods', 'Voluntary', 'Grand Rapids', 'Truck Upfit Specialist', '2024-04-15', '2026-02-06'],
  ['James Ray McFarland', 'Voluntary', 'Hudsonville', 'Trailer Mechanic / Technician', '2026-02-16', '2026-02-20'],
  ['Matthew Hough', 'Voluntary', 'Hudsonville', 'Trailer Mechanic / Technician', '2026-06-29', '2026-08-14'],
  ['Steven Chapman II', 'Voluntary', 'Warren', 'Apprentice Service Technician', '2024-01-22', '2026-04-03'],
  ['Vincent Lisowski', 'Voluntary', 'Warren', 'Apprentice Service Technician', '2024-06-03', '2026-06-04'],
  ['Brian Trombley', 'Voluntary', 'Corporate', 'Director of Corporate Projects & IT', '2015-11-23', '2026-09-15'],
].map(([name, type, location, jobTitle, hireDate, terminationDate, dataReviewNote = '']) => ({ name, type, location, jobTitle, hireDate, terminationDate, dataReviewNote, period: 'Q3 2026 baseline' }));
const PARTS_SERVICE_Q3_2026 = [
  { location: 'Cleveland', denominator: 4, voluntary: 0, involuntary: 0 },
  { location: 'Dearborn', denominator: 62, voluntary: 5, involuntary: 4 },
  { location: 'Gaylord', denominator: 7, voluntary: 2, involuntary: 0 },
  { location: 'Grand Rapids', denominator: 33, voluntary: 4, involuntary: 1 },
  { location: 'Hudsonville', denominator: 30, voluntary: 2, involuntary: 1 },
  { location: 'Warren', denominator: 22, voluntary: 2, involuntary: 0 },
  { location: 'Wixom', denominator: 8, voluntary: 0, involuntary: 1 },
];
const PARTS_SERVICE_Q3_2026_EVENTS = [
  ['Zachary Ghadieh', 'Involuntary', 'Dearborn', 'Trailer Mechanic / Technician'],
  ['Sean Matatall', 'Involuntary', 'Dearborn', 'Trailer Mechanic / Technician'],
  ['Harold Tackett', 'Involuntary', 'Dearborn', 'Trailer Mechanic / Technician'],
  ['Gary Melletat', 'Involuntary', 'Dearborn', 'Service Writer'],
  ['Sean Cullen', 'Involuntary', 'Grand Rapids', 'Truck Upfit Specialist'],
  ['Tristen Kuprienko', 'Involuntary', 'Hudsonville', 'Apprentice Service Technician'],
  ['Cordell Wyatt', 'Involuntary', 'Wixom', 'Apprentice Service Technician'],
  ['Nathan Alda', 'Voluntary', 'Dearborn', 'Warehouse Associate'],
  ['Joshua Rapley', 'Voluntary', 'Dearborn', 'Inside Parts Sales'],
  ['Wala Baha', 'Voluntary', 'Dearborn', 'Trailer Mechanic / Technician'],
  ['Jeffrey Ouellette', 'Voluntary', 'Dearborn', 'Trailer Mechanic / Technician'],
  ['Taylor Flamard', 'Voluntary', 'Dearborn', 'Trailer Mechanic / Technician'],
  ['Michael Dewater', 'Voluntary', 'Gaylord', 'Warehouse Associate / Parts Driver'],
  ['Amanda Weber', 'Voluntary', 'Gaylord', 'Service Writer'],
  ['Timothy Leys Jr', 'Voluntary', 'Grand Rapids', 'Truck Upfit Specialist'],
  ['Tyler Revard', 'Voluntary', 'Grand Rapids', 'Project Specialist'],
  ['Robert Bright', 'Voluntary', 'Grand Rapids', 'Truck Upfit Specialist'],
  ['Nathan Woods', 'Voluntary', 'Grand Rapids', 'Truck Upfit Specialist'],
  ['James Ray McFarland', 'Voluntary', 'Hudsonville', 'Trailer Mechanic / Technician'],
  ['Matthew Hough', 'Voluntary', 'Hudsonville', 'Trailer Mechanic / Technician'],
  ['Steven Chapman II', 'Voluntary', 'Warren', 'Apprentice Service Technician'],
  ['Vincent Lisowski', 'Voluntary', 'Warren', 'Apprentice Service Technician'],
].map(([name, type, location, jobTitle]) => ({ name, type, location, jobTitle, terminationDate: '', period: 'Q3 2026 baseline' }));
const PARTS_SERVICE_FACILITIES = new Set(['Cleveland', 'Dearborn', 'Gaylord', 'Grand Rapids', 'Hudsonville', 'Warren', 'Wixom']);
const PARTS_SERVICE_INCLUDED_TITLES = new Set([
  'apprentice service technician', 'building maintenance', 'commercial cleaner', 'inside parts sales', 'parts manager',
  'project specialist', 'service driver', 'service manager', 'service shop supervisor', 'service writer',
  'specialty equipment service manager', 'sr service advisor', 'sr upfit specialist', 'trailer mechanic technician',
  'truck upfit specialist', 'van upfitter', 'warehouse associate', 'warehouse associate parts driver',
  'warehouse lead', 'warehouse manager', 'yard associate',
]);
const PARTS_SERVICE_EXCLUDED_TITLES = new Set([
  'outside parts sales', 'outside parts sales manager', 'equipment sales', 'equipment design consultant',
  'trailer sales', 'trailer sales manager', 'trailer equipment sales', 'vp of trailers', 'general manager',
]);
const TECHNICIAN_TURNOVER_TITLES = new Set([
  'sr upfit specialist',
  'trailer mechanic technician',
  'truck upfit specialist',
  'van upfitter',
]);
const isApprenticeInternTechnicianTitle = title => {
  const key = normalize(title);
  return key.includes('technician') && (key.includes('apprentice') || key.includes('intern'));
};
const isTechnicianTurnoverTitle = title => {
  const key = normalize(title);
  if (isApprenticeInternTechnicianTitle(key)) return false;
  return TECHNICIAN_TURNOVER_TITLES.has(key);
};
const CRITICAL_ROLE_DISPOSITIONS_2026 = new Map([
  ['micah herin', { replacement: 'Position eliminated', replacementStatus: 'Closed — position eliminated; no replacement planned', vacancyDays: 0 }],
  ['brian trombley', { replacement: 'Responsibilities consolidated internally', replacementStatus: 'Closed — responsibilities consolidated; no replacement planned', vacancyDays: 0 }],
]);
const defaultPartsServiceClassification = title => {
  const key = normalize(title);
  if (!key) return 'review';
  if (key.includes('general manager') || PARTS_SERVICE_EXCLUDED_TITLES.has(key)) return 'excluded';
  if (PARTS_SERVICE_INCLUDED_TITLES.has(key)) return 'included';
  return 'review';
};
const partsServiceClassificationMap = records => new Map((records || []).map(record => [normalize(record.jobTitle), clean(record.status).toLowerCase()]));
const partsServiceClassification = (title, classifications = new Map()) => classifications.get(normalize(title)) || defaultPartsServiceClassification(title);
const isPartsServiceFacilityEmployee = (employee, classifications = new Map()) => {
  const location = canonicalTurnoverLocation(employee.Location || employee.location);
  if (!PARTS_SERVICE_FACILITIES.has(location)) return false;
  return partsServiceClassification(employee['Job Title'] || employee.jobTitle, classifications) === 'included';
};
const turnoverBaseEmployee = employee => ({
  name: clean(employee.name) || employeeName(employee) || 'Name Not Recorded',
  jobTitle: clean(employee.jobTitle || employee['Job Title']) || 'Not Recorded',
  department: clean(employee.department || employee['Home Department'] || employee.Department) || 'Not Recorded',
  location: canonicalTurnoverLocation(employee.location || employee.Location),
  status: clean(employee.status || employee['Position Status']) || 'Not Recorded',
});
const canonicalTurnoverLocation = value => {
  const key = normalize(value);
  if (['corporate', 'northville'].includes(key)) return 'Corporate';
  if (['dearborn', 'dearborn warehouse'].includes(key)) return 'Dearborn';
  if (['ohio cleveland', 'cleveland'].includes(key)) return 'Cleveland';
  return clean(value) || 'Not Recorded';
};
const turnoverRate = (count, denominator) => denominator ? Math.round(count / denominator * 1000) / 10 : 0;
const turnoverSummary = rows => {
  const denominator = rows.reduce((sum, row) => sum + row.denominator, 0);
  const voluntary = rows.reduce((sum, row) => sum + row.voluntary, 0);
  const involuntary = rows.reduce((sum, row) => sum + row.involuntary, 0);
  return {
    denominator,
    voluntary,
    involuntary,
    total: voluntary + involuntary,
    totalRate: turnoverRate(voluntary + involuntary, denominator),
    voluntaryRate: turnoverRate(voluntary, denominator),
    involuntaryRate: turnoverRate(involuntary, denominator),
  };
};
const turnoverRowsWithRates = rows => rows.map(row => ({
  ...row,
  total: row.voluntary + row.involuntary,
  totalRate: turnoverRate(row.voluntary + row.involuntary, row.denominator),
  voluntaryRate: turnoverRate(row.voluntary, row.denominator),
  involuntaryRate: turnoverRate(row.involuntary, row.denominator),
}));
const daysBetween = (from, to) => {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, Math.round((end - start) / 86400000)) : null;
};
const scoreByUpperBounds = (value, bands) => {
  for (const [maximum, score] of bands) if (value <= maximum) return score;
  return bands[bands.length - 1]?.[1] || 0;
};
const isManagementTitle = value => /\b(manager|director|chief|president|vice president|vp|ceo|coo|cfo|clo)\b/i.test(clean(value));
const ageOnDate = (birthDate, asOf = '2026-12-31') => {
  const birth = dateOnly(birthDate);
  if (!birth) return null;
  const [by, bm, bd] = birth.split('-').map(Number);
  const [ay, am, ad] = asOf.split('-').map(Number);
  return ay - by - (am < bm || (am === bm && ad < bd) ? 1 : 0);
};
const median = values => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2 * 10) / 10;
};
const percent = (count, total) => total ? Math.round(count / total * 1000) / 10 : 0;
const isPreEmploymentCancellation = employee => {
  const hireDate = employeeHireDate(employee);
  const terminationDate = dateOnly(employee?.['Termination Date']);
  const terminatedBeforeStartDate = isTerminated(employee) && hireDate && hireDate > easternDateKey();
  const terminationPrecedesHire = hireDate && terminationDate && terminationDate < hireDate;
  const explicitlyMarked = employee?.['Pre-Employment Cancellation'] === true;
  const confirmedHistoricalRecord = CONFIRMED_PRE_EMPLOYMENT_CANCELLATIONS.has(normalize(employeeName(employee)));
  return Boolean(explicitlyMarked || confirmedHistoricalRecord || terminatedBeforeStartDate || terminationPrecedesHire);
};

function taskIncomplete(task = {}, finalRequired = false) {
  if (task.required !== true && task.applicable !== true) return false;
  return finalRequired ? !task.finalReviewedAt : !(task.checkedAt || task.completedAt);
}

function employmentChangeIncomplete(record = {}) {
  return taskIncomplete(record.tasks?.file, true)
    || taskIncomplete(record.tasks?.payroll, true)
    || taskIncomplete(record.tasks?.insurance)
    || taskIncomplete(record.tasks?.retirement)
    || taskIncomplete(record.tasks?.followUp || record.tasks?.other, true);
}

function employmentChangeDetails(record = {}) {
  const details = (Array.isArray(record.changes) ? record.changes : []).map(change => {
    const field = clean(change?.field) || 'Employee Information';
    const from = clean(change?.from);
    const to = clean(change?.to);
    return from && to ? `${field}: ${from} → ${to}` : to ? `${field}: ${to}` : field;
  });
  if (record.requestedTracking?.payroll === true) details.push('Payroll Change Requested');
  if (record.requestedTracking?.insurance === true) details.push('Insurance Change Requested');
  if (record.requestedTracking?.retirement === true) details.push('401(k) Change Requested');
  return [...new Set(details)].join(' | ') || 'Change details not recorded';
}

const employmentChangeTitleLevel = (value) => {
  const title = normalize(value);
  if (/\b(chief|president|ceo|cfo|coo|clo)\b/.test(title)) return 8;
  if (/\b(vp|vice president)\b/.test(title)) return 7;
  if (/director/.test(title)) return 6;
  if (/general manager/.test(title)) return 5;
  if (/manager/.test(title)) return 4;
  if (/(master|senior|\bsr\b|supervisor|\blead\b)/.test(title)) return 3;
  if (/(apprentice|intern|trainee)/.test(title)) return 0;
  return title ? 1 : 0;
};

const CONFIRMED_2026_SYSTEM_DATA_CORRECTIONS = new Set([
  'william mccullough|2026-10-29',
  'andrea babikian|2026-10-30',
  'cody stevens|2026-11-03',
  'robert brooks|2026-11-03',
  'mark nash|2026-12-08',
]);

function isEmploymentDataCorrection(record = {}) {
  const key = `${normalize(record.employeeName)}|${dateOnly(record.effectiveDate)}`;
  const reason = normalize(`${record.reason || ''} ${record.notes || ''}`);
  return CONFIRMED_2026_SYSTEM_DATA_CORRECTIONS.has(key)
    || /\b(data correction|system correction|system cleanup|correct(?:ed|ion)? (?:the )?(?:information|record|data))\b/.test(reason);
}

function classifyEmploymentChange(record = {}) {
  const changes = Array.isArray(record.changes) ? record.changes : [];
  const reason = normalize(`${record.reason || ''} ${record.notes || ''}`);
  const titleChanges = changes.filter(change => normalize(change?.field) === 'job title');
  const explicitPromotion = /\b(promote|promoted|promotion|advanced|advancement)\b/.test(reason);
  const upwardTitleChange = titleChanges.some(change => employmentChangeTitleLevel(change?.to) > employmentChangeTitleLevel(change?.from));
  const organizationalFields = new Set(['job title', 'home department', 'department', 'location', 'supervisor', 'reports to']);
  const compensationFields = /pay|rate|salary|wage|insurance|401|retirement|benefit/;
  const hasOrganizationalChange = changes.some(change => organizationalFields.has(normalize(change?.field)));
  const hasCompensationOrBenefitChange = record.requestedTracking?.payroll === true
    || record.requestedTracking?.insurance === true
    || record.requestedTracking?.retirement === true
    || changes.some(change => compensationFields.test(normalize(change?.field)));
  const dataCorrection = isEmploymentDataCorrection(record);
  const category = dataCorrection
    ? 'other'
    : explicitPromotion || upwardTitleChange
    ? 'promotion'
    : hasOrganizationalChange
      ? 'lateral_movement'
      : hasCompensationOrBenefitChange
        ? 'compensation_benefits'
        : 'other';
  return {
    category,
    employeeName: clean(record.employeeName) || 'Name Not Recorded',
    effectiveDate: dateOnly(record.effectiveDate),
    reason: dataCorrection ? 'System Data Correction' : clean(record.reason),
    details: employmentChangeDetails(record),
  };
}

function classifyArchivedEmploymentChange(record = {}) {
  const reason = normalize(record.reason);
  const combined = normalize(`${record.oldInformation || ''} ${record.newInformation || ''} ${record.reason || ''}`);
  const confirmedTechnicianConversion = record.flags?.jobTitle === true && (
    (normalize(record.employeeName) === 'reagan riley' && dateOnly(record.effectiveDate) === '2026-10-05')
    || (normalize(record.employeeName) === 'gavin chapman' && dateOnly(record.effectiveDate) === '2026-07-27')
  );
  const explicitPromotion = /\b(promote|promoted|promotion|advanced|advancement)\b/.test(reason)
    || /apprentice.*(?:to|into).*technician/.test(combined)
    || confirmedTechnicianConversion;
  const upwardTitleChange = record.flags?.jobTitle === true
    && employmentChangeTitleLevel(`${record.newInformation || ''} ${record.reason || ''}`) > employmentChangeTitleLevel(record.jobTitle);
  const hasOrganizationalChange = record.flags?.jobTitle === true || record.flags?.location === true
    || record.flags?.department === true || record.flags?.reportingLine === true;
  const hasCompensationOrBenefitChange = record.flags?.salary === true || record.flags?.timeOff === true
    || /\b(pay|salary|wage|rate|insurance|401|retirement|benefit|commission|pto)\b/.test(combined);
  const dataCorrection = isEmploymentDataCorrection(record);
  const category = dataCorrection
    ? 'other'
    : explicitPromotion || upwardTitleChange
    ? 'promotion'
    : hasOrganizationalChange
      ? 'lateral_movement'
      : hasCompensationOrBenefitChange
        ? 'compensation_benefits'
        : 'other';
  const selectedChanges = [
    record.flags?.jobTitle && 'Job Title', record.flags?.location && 'Location', record.flags?.department && 'Department',
    record.flags?.reportingLine && 'Reporting Line', record.flags?.salary && 'Salary', record.flags?.timeOff && 'Time Off Policy',
    record.flags?.workerCategory && 'Worker Category', record.flags?.schedule && 'Working Schedule', record.flags?.other && 'Other',
  ].filter(Boolean);
  const details = [
    selectedChanges.length ? `Selected changes: ${selectedChanges.join(', ')}` : '',
    clean(record.oldInformation) ? `Old: ${clean(record.oldInformation)}` : '',
    clean(record.newInformation) ? `New: ${clean(record.newInformation)}` : '',
  ].filter(Boolean).join(' | ') || 'Change details not recorded';
  return {
    category,
    employeeName: clean(record.employeeName) || 'Name Not Recorded',
    effectiveDate: dateOnly(record.effectiveDate),
    reason: dataCorrection ? 'System Data Correction' : clean(record.reason),
    details,
    source: '2026 Employment Status Change form archive',
  };
}

function compensationRecord(name) {
  const key = normalize(name);
  const salary = SALARY_EMPLOYEES.find(employee => normalize(employee.name) === key);
  if (salary) return { payType: 'Salary', rate: salary.regularPay, source: 'Compensation Analysis salary snapshot effective November 1, 2026' };
  const hourly = HOURLY_EMPLOYEES.find(employee => normalize(employee.name) === key);
  if (hourly) return { payType: 'Hourly', rate: hourly.hourlyRate, source: 'Compensation Analysis hourly-rate snapshot' };
  return null;
}

function findLocationMatch(employees, question) {
  const normalizedQuestion = ` ${normalize(question)} `;
  const locations = [...new Set(employees.map(employee => clean(employee.Location)).filter(Boolean))];
  const matches = locations.filter(location => normalizedQuestion.includes(` ${normalize(location)} `));
  if (!matches.length) return '';
  return matches.sort((a, b) => normalize(b).length - normalize(a).length)[0];
}

function locationEmployeeDetails(employee) {
  const jobTitle = clean(employee['Job Title']) || 'Job title not recorded';
  const department = clean(employee['Home Department'] || employee.Department) || 'Department not recorded';
  const status = clean(employee['Position Status']) || 'Status not recorded';
  const payType = clean(employee['Pay Category']) || 'Pay type not recorded';
  return `${employeeName(employee)} — ${jobTitle} | ${department} | ${status} | ${payType}`;
}

function createExecutiveRouter({ uri, databaseName, requireExecutiveSession }) {
  const router = express.Router();
  const createClient = () => new MongoClient(uri, { serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true } });
  router.use(requireExecutiveSession);

  const isMyra = req => clean(req.adminSession?.email).toLowerCase() === 'myu@royaltrailersales.com';
  const draftRequested = req => req.query?.draft === '1' && isMyra(req);
  const fetchDraftSection = async (req, path) => {
    const origin = `${req.protocol}://${req.get('host')}`;
    const separator = path.includes('?') ? '&' : '?';
    const response = await fetch(`${origin}${path}${separator}draft=1`, { headers: { cookie: clean(req.headers.cookie) } });
    if (!response.ok) throw new Error(`Draft section ${path} returned ${response.status}.`);
    return response.json();
  };

  const validSection = (key, item) => Boolean({
    assessment: Array.isArray(item?.sections),
    operationalEfficiency: item?.companyApp && item?.recruitment,
    workforceStability: Number.isFinite(item?.preliminaryScore),
    benchStrength: Number.isFinite(item?.talentReadinessScore),
    safetyPerformance: Array.isArray(item?.recordableCases) && item?.annualComparison?.some(row => row.year === 2026),
    payStructure: Array.isArray(item?.salaryEmployees) && Array.isArray(item?.hourlyEmployees),
    overviewTurnover: item?.ytd?.summary && item?.partsService?.ytd,
  }[key]);
  const archivedSection = key => async (req, res, next) => {
    if (!isMyra(req)) return res.status(403).json({ error: 'Annual Assessment access restricted.' });
    const version = req.query?.version;
    if (version !== undefined && (typeof version !== 'string' || !/^[1-9]\d*$/.test(version) || !Number.isSafeInteger(Number(version)) || req.query.draft !== undefined)) {
      return res.status(400).json({ error: 'Select one valid annual version or draft.' });
    }
    if (draftRequested(req) || !shouldLoadAnnualSnapshot(2026, version)) return next();
    const client = createClient();
    try {
      await client.connect();
      const snapshot = await loadAnnualSnapshot(client.db(databaseName), 2026, req.query?.version);
      const response = snapshotSection(snapshot, key);
      if (validSection(key, response)) {
        if (req.path?.endsWith('.xlsx')) { res.locals.safety = response; return next(); }
        return res.json(response);
      }
      return res.status(404).json({ error: snapshot
        ? `${key === 'operationalEfficiency' ? 'Operational Efficiency' : 'Annual Assessment'} was not archived in version ${snapshot.version}. Live data will not be substituted.`
        : 'No published Annual Assessment found for this selection.' });
    } catch (error) {
      console.error('Unable to load the published Annual Assessment snapshot:', error);
      return res.status(500).json({ error: 'Annual archive unavailable. Live data will not be substituted.' });
    } finally {
      await client.close().catch(() => {});
    }
  };
  router.get('/annual-assessment/2026', archivedSection('assessment'));

  router.get('/annual-assessment/2026', (req, res) => {
    if (clean(req.adminSession?.email).toLowerCase() !== 'myu@royaltrailersales.com') {
      return res.status(403).json({ error: 'The 2026 Annual Assessment is currently a private draft for Myra Yu.' });
    }
    return res.json({
      year: 2026,
      status: 'Private Draft',
      audience: 'Myra Review Only',
      reportingPeriod: { from: '2026-01-01', to: '2026-12-31' },
      title: '2026 Human Capital & Safety Annual Assessment',
      subtitle: 'Enterprise workforce, safety, and operating-system review',
      royalStandard: 75,
      scoringBands: [
        { minimum: 0, maximum: 59, label: 'Priority Attention' },
        { minimum: 60, maximum: 74, label: 'Improvement Needed' },
        { minimum: 75, maximum: 84, label: 'Meets Royal Standard' },
        { minimum: 85, maximum: 100, label: 'Strong' },
      ],
      sections: [
        { id: 'workforce-stability', title: 'Workforce Stability', weight: 25, status: 'Final Score', description: 'Measures Royal’s ability to retain employees, limit avoidable turnover, sustain critical roles, and maintain stability across locations.', dataConfidence: 'Validated System Data & Management Review', criteria: ['Company turnover versus target', 'Voluntary turnover', 'Early turnover', 'Location concentration', 'Technician retention', 'Critical-position stability'] },
        { id: 'talent-readiness', title: 'Talent Readiness', weight: 15, status: 'Final Score', score: 84, scoreLabel: 'Meets Royal Standard', description: 'Evaluates training completion, workforce continuity, management structure, and visible pathways for employees to build capability and advance internally.', dataConfidence: 'Validated System Data & Management Review', criteria: ['Training completion and location consistency', 'Workforce age and critical-role continuity', 'Management structure and span of control', 'Internal development and career pathways'] },
        { id: 'pay-structure', title: 'Pay & Workforce Structure', weight: 20, status: 'Final Score', score: 86, scoreLabel: 'Strong', description: 'Royal’s pay structure is strong overall: Salary and Hourly classifications are generally consistent, same-position base pay is broadly aligned, and external-market review is concentrated on positions below the applicable market low end. The principal development need is clearer career leveling for large technical and operational job populations.', dataConfidence: 'Validated Compensation Analysis & Management Review', criteria: ['FLSA and pay-type consistency', 'Job-family and career architecture', 'Same-position base-pay consistency', 'Positions below external market low end'] },
        { id: 'safety-performance', title: 'Safety Performance', weight: 20, status: 'Final Score', score: SAFETY_PERFORMANCE_2026.score, scoreLabel: SAFETY_PERFORMANCE_2026.scoreLabel, description: 'Measures incident and OSHA-recordable trends, injury concentration, prevention opportunities, cost severity, and workers’ compensation outcomes.', dataConfidence: 'Validated 2026 Safety Records & Management Review', criteria: ['Five-year incident and OSHA-recordable trend', 'Location, cause, and body-part concentration', 'Preventive control opportunities', 'Injury cost and severity', 'Workers’ compensation outcome'] },
        { id: 'operational-recruitment-efficiency', title: 'Operational Efficiency', weight: 20, status: 'Final Score', score: 88, scoreLabel: 'Strong', description: 'Royal combines efficient recruiting spend, employee-platform adoption, a lean 2.0-FTE HR structure, and an integrated HR & Safety system estimated to improve productivity by 30%. Wellness Portal adoption remains the clearest registration opportunity.', dataConfidence: 'Validated Recruiting, Platform Adoption & Management Review', criteria: ['Recruiting efficiency and conversion', 'Employee platform adoption', 'HR operating leverage', 'HR & Safety system productivity gain'] },
      ],
    });
  });

  router.get('/annual-assessment/2026/operational-efficiency', archivedSection('operationalEfficiency'), async (req, res) => {
    if (!isMyra(req)) return res.status(403).json({ error: 'The 2026 Annual Assessment is currently a private draft for Myra Yu.' });
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const employees = await db.collection('employees').find({}).toArray();
      const eligible = employees.filter(employee => !isExcludedTestEmployee(employee) && !isTerminated(employee));
      const usernames = eligible.map(employee => clean(employee.username)).filter(Boolean);
      const acceptances = usernames.length
        ? await db.collection('disclaimer acceptances').find({ accepted: true, username: { $in: usernames } })
          .collation({ locale: 'en', strength: 2 }).project({ username: 1, timestamp: 1, accepted: 1 }).toArray()
        : [];
      const earliestAcceptanceByUsername = buildEarliestAcceptanceMap(acceptances);
      const registered = eligible.filter(employee => normalize(employee.isActivated) === 'true' || Boolean(resolveAppRegistrationDate(employee, earliestAcceptanceByUsername)));
      const hrFte = 2;
      const employeeBase = eligible.length;
      const gloveboxMembers = 190;
      return res.json({
        score: 88,
        scoreLabel: 'Strong',
        employeeBase,
        companyApp: { registered: registered.length, eligible: employeeBase, rate: employeeBase ? registered.length / employeeBase : 0 },
        glovebox: { registered: gloveboxMembers, eligible: employeeBase, rate: employeeBase ? gloveboxMembers / employeeBase : 0, source: 'Management-provided membership count' },
        adp: { registered: 202, eligible: employeeBase, rate: employeeBase ? 202 / employeeBase : 0, source: 'Management-provided registration count' },
        wellness: { registered: 129, eligible: employeeBase, rate: employeeBase ? 129 / employeeBase : 0, source: 'Management-provided registration count' },
        hrOperatingLeverage: { hrEmployees: hrFte, employeeBase, hrPer100: employeeBase ? hrFte / employeeBase * 100 : 0, employeesPerHr: employeeBase / hrFte, shrmMedianPer100: 1.98, source: 'Management-confirmed HR FTE' },
        recruitment: { spend: 29385.5, impressions: 465620, clicks: 15660, applyStarts: 2580, applications: 2261, trackedOutcomes: 17, actualHires: 12, withdrawn: 4, declined: 1 },
      });
    } catch (error) {
      console.error('Unable to load Operational Efficiency assessment:', error);
      return res.status(500).json({ error: 'Operational Efficiency data could not be loaded.' });
    } finally { await client.close().catch(() => {}); }
  });

  router.get('/annual-assessment/2026/pay-structure', archivedSection('payStructure'), async (req, res) => {
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const [employees, changes] = await Promise.all([
        db.collection('employees').find({}, { projection: { 'First Name': 1, 'Last Name': 1, 'Pay Rate': 1, 'Pay Rate Type': 1, 'Pay Category': 1, 'Pay Rate Updated At': 1 } }).toArray(),
        db.collection('employee_hr_employment_change').find({}, { projection: { employeeId: 1, effectiveDate: 1, requestedTracking: 1, changes: 1, tasks: 1 } }).toArray(),
      ]);
      return res.json(require('../compensation/analysis').getCompensationGrossPayAnalysis(employees, changes));
    } catch { return res.status(500).json({ error: 'Pay structure unavailable.' }); }
    finally { await client.close().catch(() => {}); }
  });

  router.get('/annual-assessment/2026/snapshots', async (req, res) => {
    const client = createClient();
    try {
      await client.connect();
      const versions = await client.db(databaseName).collection('executive_annual_assessment_snapshots')
        .find({ year: 2026 }, { projection: { data: 0 } }).sort({ version: -1 }).toArray();
      return res.json({
        year: 2026,
        canPublish: isMyra(req),
        hasPublishedSnapshot: versions.length > 0,
        latestVersion: versions[0]?.version || null,
        versions: versions.map(snapshotMeta),
      });
    } catch (error) {
      console.error('Unable to load Annual Assessment snapshot versions:', error);
      return res.status(500).json({ error: 'Unable to load the Annual Assessment version history.' });
    } finally {
      await client.close().catch(() => {});
    }
  });

  router.post('/annual-assessment/2026/snapshots/publish', async (req, res) => {
    if (!isMyra(req)) return res.status(403).json({ error: 'Only Myra Yu can publish the 2026 Annual Assessment.' });
    const revisionNote = clean(req.body?.revisionNote);
    const client = createClient();
    try {
      const paths = {
        assessment: '', workforceStability: '/workforce-stability',
        benchStrength: '/talent-readiness/bench-strength', safetyPerformance: '/safety-performance',
        operationalEfficiency: '/operational-efficiency', payStructure: '/pay-structure',
      };
      const data = Object.fromEntries(await Promise.all(Object.entries(paths).map(async ([key, suffix]) =>
        [key, await fetchDraftSection(req, '/api/executive/annual-assessment/2026' + suffix)])));
      data.overviewTurnover = (await fetchDraftSection(req, '/api/executive/overview')).turnover;
      if (!Object.entries(data).every(([key, value]) => validSection(key, value))) throw new Error('Incomplete annual report');
      await client.connect();
      const db = client.db(databaseName);
      const collection = db.collection('executive_annual_assessment_snapshots');
      await collection.createIndex({ year: 1, version: 1 }, { unique: true });
      const latest = await collection.find({ year: 2026 }).sort({ version: -1 }).limit(1).next();
      const version = (latest?.version || 0) + 1;
      const document = createAnnualSnapshotDocument({
        year: 2026,
        version,
        publishedBy: req.adminSession?.email,
        revisionNote,
        sourceCommit: process.env.HEROKU_SLUG_COMMIT || '',
        data,
      });
      await collection.insertOne(document);
      if (latest) {
        await collection.updateOne(
          { _id: latest._id },
          { $set: { status: 'Superseded', supersededAt: document.publishedAt, supersededByVersion: version } },
        );
      }
      return res.status(201).json({ snapshot: snapshotMeta(document), revisionNote: document.revisionNote });
    } catch (error) {
      console.error('Unable to publish Annual Assessment snapshot:', error);
      return res.status(500).json({ error: 'The Annual Assessment snapshot could not be published. No existing version was changed.' });
    } finally {
      await client.close().catch(() => {});
    }
  });

  router.get('/annual-assessment/2026/safety-performance', archivedSection('safetyPerformance'));

  router.get('/annual-assessment/2026/safety-performance', (req, res) => {
    if (clean(req.adminSession?.email).toLowerCase() !== 'myu@royaltrailersales.com') {
      return res.status(403).json({ error: 'The 2026 Annual Assessment is currently a private draft for Myra Yu.' });
    }
    return res.json(SAFETY_PERFORMANCE_2026);
  });

  router.get('/annual-assessment/2026/safety-performance/report.xlsx', archivedSection('safetyPerformance'), async (req, res) => {
    if (clean(req.adminSession?.email).toLowerCase() !== 'myu@royaltrailersales.com') {
      return res.status(403).json({ error: 'The 2026 Safety Performance report is currently available only to Myra Yu.' });
    }
    try {
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'Royal Truck and Utility Trailer';
      workbook.created = new Date('2026-12-14T12:00:00-05:00');
      workbook.subject = '2026 OSHA Recordable Incident Review';

      const headerStyle = sheet => {
        sheet.views = [{ state: 'frozen', ySplit: 1 }];
        sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columnCount } };
        sheet.getRow(1).height = 28;
        sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
        sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
        sheet.getRow(1).alignment = { vertical: 'middle', wrapText: true };
        sheet.eachRow((row, rowNumber) => {
          if (rowNumber > 1) row.alignment = { vertical: 'top', wrapText: true };
        });
      };

      const summary = workbook.addWorksheet('Executive Summary');
      summary.columns = [{ header: 'Measure', key: 'measure', width: 38 }, { header: '2026 Result', key: 'result', width: 26 }, { header: 'Interpretation', key: 'interpretation', width: 75 }];
      const safety = res.locals?.safety || SAFETY_PERFORMANCE_2026;
      const year = safety.annualComparison.find(row => row.year === 2026);
      summary.addRows([
        { measure: 'Total incidents', result: year.incidents },
        { measure: 'OSHA-recordable cases', result: year.recordables },
        { measure: 'Total injury cost', result: year.totalCost },
        { measure: 'Source', result: safety.snapshot ? 'Version ' + safety.snapshot.version : 'Private draft', interpretation: safety.snapshot?.contentHash },
        { measure: 'Business cutoff', result: safety.snapshot?.businessCutoff || '2026-12-31' },
        { measure: 'Published', result: safety.snapshot?.publishedAt || 'Not published' },
      ]);
      summary.getColumn('result').numFmt = '$#,##0.00';
      summary.getCell('B2').numFmt = '0'; summary.getCell('B3').numFmt = '0'; summary.getCell('B5').numFmt = '@'; summary.getCell('B6').numFmt = '@'; summary.getCell('B7').numFmt = '@';
      headerStyle(summary);

      const locations = workbook.addWorksheet('Location Frequency');
      locations.columns = [{ header: 'Occurrence Location', key: 'location', width: 34 }, { header: 'Recordable Cases', key: 'count', width: 20 }, { header: 'Share of Cases', key: 'share', width: 22 }];
      safety.locationFrequency.forEach(row => locations.addRow({ ...row, share: row.share / 100 }));
      locations.getColumn('share').numFmt = '0.0%';
      headerStyle(locations);

      const causes = workbook.addWorksheet('Cause Frequency');
      causes.columns = [{ header: 'Primary Cause Pattern', key: 'cause', width: 48 }, { header: 'Recordable Cases', key: 'count', width: 20 }, { header: 'Share of Cases', key: 'share', width: 22 }, { header: 'Recommended Prevention Focus', key: 'focus', width: 72 }];
      const causeFocus = {
        'Struck by / contact with object': 'Improve hand-clearance controls, equipment positioning, overhead clearance, lock verification, and physical warnings.',
        'Overexertion / strain / forceful work': 'Use lift assists, two-person handling, alternative tools, ergonomic task design, and body-mechanics coaching.',
        'Cut / puncture / tool contact': 'Strengthen machine guarding, cut-resistant PPE, utility-knife methods, housekeeping, and task-specific tool training.',
        'Slip / fall': 'Keep steps and access points clear, improve access methods, and inspect walking/working surfaces before use.',
        'Motor vehicle': 'Continue defensive-driving expectations and vehicle-incident review; the 2026 recordable was a third-party rear-end collision with limited direct control.',
      };
      safety.causeFrequency.forEach(row => causes.addRow({ ...row, share: row.share / 100, focus: causeFocus[row.cause] || '' }));
      causes.getColumn('share').numFmt = '0.0%';
      headerStyle(causes);

      const cases = workbook.addWorksheet('Recordable Cases');
      cases.columns = [
        { header: 'Incident Date', key: 'date', width: 16 }, { header: 'Employee', key: 'employee', width: 24 },
        { header: 'Occurrence Location', key: 'location', width: 24 }, { header: 'Job Title', key: 'jobTitle', width: 30 },
        { header: 'Primary Cause Pattern', key: 'cause', width: 38 }, { header: 'Body Area', key: 'body', width: 20 },
        { header: 'Prevention Opportunity', key: 'controlReview', width: 62 }, { header: 'Prevention Classification', key: 'classification', width: 28 },
      ];
      safety.recordableCases.forEach(row => cases.addRow({
        ...row,
        classification: /limited direct/i.test(row.controlReview) ? 'Limited direct control' : 'Identifiable prevention opportunity',
      }));
      headerStyle(cases);
      cases.getColumn('date').numFmt = 'mm/dd/yyyy';

      [summary, locations, causes, cases].forEach(sheet => {
        sheet.eachRow((row, rowNumber) => {
          row.eachCell(cell => { cell.border = { bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } } }; });
          if (rowNumber > 1 && rowNumber % 2 === 1) row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0FDFA' } };
        });
      });

      const buffer = await workbook.xlsx.writeBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="Royal_2026_OSHA_Recordable_Incident_Report.xlsx"');
      return res.send(Buffer.from(buffer));
    } catch (error) {
      console.error('Unable to create the 2026 OSHA Recordable Incident report:', error);
      return res.status(500).json({ error: 'The 2026 OSHA Recordable Incident report could not be created.' });
    }
  });

  router.get('/annual-assessment/2026/workforce-stability', archivedSection('workforceStability'), async (req, res) => {
    if (clean(req.adminSession?.email).toLowerCase() !== 'myu@royaltrailersales.com') {
      return res.status(403).json({ error: 'The 2026 Annual Assessment is currently a private draft for Myra Yu.' });
    }
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);

      const [employees, terminationRecords, employmentChanges] = await Promise.all([
        db.collection('employees').find({}).toArray(),
        db.collection('employee_hr_termination').find({}).toArray(),
        db.collection('employee_hr_employment_change').find({}).toArray(),
      ]);
      const terminationByEmployeeId = new Map(terminationRecords.map(record => [clean(record.employeeId), record]));
      const employeeByName = new Map(employees.map(employee => [normalize(employeeName(employee)), employee]));
      const analysisAsOf = turnover2026AsOf();
      const locationMap = new Map(TURNOVER_Q3_2026.map(row => [row.location, { ...row, denominator: row.voluntary + row.involuntary }]));
      const activeAndLeave = employees.filter(employee => {
        const status = normalize(employee['Position Status']);
        return !isExcludedTestEmployee(employee) && !isPreEmploymentCancellation(employee) && !dateOnly(employee['Termination Date'])
          && canonicalTurnoverLocation(employee.Location) !== 'Not Recorded' && ['active', 'leave'].includes(status);
      });
      activeAndLeave.forEach(employee => {
        const location = canonicalTurnoverLocation(employee.Location);
        const row = locationMap.get(location) || { location, denominator: 0, voluntary: 0, involuntary: 0 };
        row.denominator += 1;
        locationMap.set(location, row);
      });

      const turnoverEvents = TURNOVER_Q3_2026_EVENTS.map(event => {
        const employee = employeeByName.get(normalize(event.name));
        return { ...event, employeeId: employee?._id ? String(employee._id) : '' };
      });
      const unclassified = [];
      for (const employee of employees) {
        if (isExcludedTestEmployee(employee) || isPreEmploymentCancellation(employee)) continue;
        const hireDate = employeeHireDate(employee);
        const terminationDate = dateOnly(employee['Termination Date']);
        if (!terminationDate || terminationDate < '2026-10-01' || terminationDate > analysisAsOf || (hireDate && terminationDate < hireDate)) continue;
        if (TURNOVER_Q3_2026_INCLUDED_NAMES.has(normalize(employeeName(employee)))) continue;
        const terminationType = clean(employee['Termination Type'] || terminationByEmployeeId.get(String(employee._id))?.terminationType);
        if (['Deceased', 'Retired'].includes(terminationType)) continue;
        if (!['Voluntary', 'Involuntary'].includes(terminationType)) {
          unclassified.push(employeeName(employee) || 'Name Not Recorded');
          continue;
        }
        const location = canonicalTurnoverLocation(employee.Location);
        if (location === 'Not Recorded') continue;
        const row = locationMap.get(location) || { location, denominator: 0, voluntary: 0, involuntary: 0 };
        row.denominator += 1;
        row[terminationType.toLowerCase()] += 1;
        locationMap.set(location, row);
        turnoverEvents.push({
          name: employeeName(employee) || 'Name Not Recorded', type: terminationType, location,
          jobTitle: clean(employee['Job Title']) || 'Not Recorded', terminationDate, hireDate,
          employeeId: String(employee._id), period: 'After Q3 2026',
        });
      }
      const locations = turnoverRowsWithRates([...locationMap.values()].sort((a, b) => a.location.localeCompare(b.location)));
      const summary = turnoverSummary(locations);
      const datedEvents = turnoverEvents.map(event => {
        const employee = employeeByName.get(normalize(event.name));
        const isQ3Baseline = event.period === 'Q3 2026 baseline';
        const hireDate = isQ3Baseline ? event.hireDate : event.hireDate || employeeHireDate(employee);
        const terminationDate = isQ3Baseline ? event.terminationDate : event.terminationDate || dateOnly(employee?.['Termination Date']);
        return { ...event, hireDate, terminationDate, tenureDays: hireDate && terminationDate ? daysBetween(hireDate, terminationDate) : null };
      });
      const early90 = datedEvents.filter(event => event.tenureDays != null && event.tenureDays <= 90);
      const early365 = datedEvents.filter(event => event.tenureDays != null && event.tenureDays <= 365);
      const measurableTerminations = datedEvents.filter(event => event.tenureDays != null);
      const incompleteTenureRecords = datedEvents.filter(event => event.tenureDays == null);
      const tenureBands = [
        { id: 'within-3-months', label: 'Within 3 months', min: 0, max: 90 },
        { id: '3-6-months', label: '3–6 months', min: 91, max: 180 },
        { id: '6-12-months', label: '6–12 months', min: 181, max: 365 },
        { id: '1-1-5-years', label: '1–1.5 years', min: 366, max: 548 },
        { id: '1-5-2-years', label: '1.5–2 years', min: 549, max: 730 },
        { id: '2-3-years', label: '2–3 years', min: 731, max: 1095 },
        { id: 'more-than-3-years', label: 'More than 3 years', min: 1096, max: Number.POSITIVE_INFINITY },
      ];
      const tenureDistribution = tenureBands.map((band) => {
        const events = measurableTerminations.filter(event => event.tenureDays >= band.min && event.tenureDays <= band.max);
        const voluntary = events.filter(event => event.type === 'Voluntary').length;
        const involuntary = events.filter(event => event.type === 'Involuntary').length;
        return {
          id: band.id,
          label: band.label,
          total: events.length,
          voluntary,
          involuntary,
          events,
          percentage: measurableTerminations.length ? Math.round(events.length / measurableTerminations.length * 1000) / 10 : 0,
        };
      });
      const early90Share = measurableTerminations.length ? Math.round(early90.length / measurableTerminations.length * 1000) / 10 : 0;
      const early365Share = measurableTerminations.length ? Math.round(early365.length / measurableTerminations.length * 1000) / 10 : 0;
      const highTurnoverLocations = locations.filter(row => row.totalRate > 20);
      const technicianEvents = datedEvents.filter(event => isTechnicianTurnoverTitle(event.jobTitle));
      const apprenticeInternTechnicianEvents = datedEvents.filter(event => isApprenticeInternTechnicianTitle(event.jobTitle));
      const technicianLocations = locations.map((locationRow) => {
        const location = locationRow.location;
        const activeTechnicians = activeAndLeave.filter(employee =>
          canonicalTurnoverLocation(employee.Location) === location && isTechnicianTurnoverTitle(employee['Job Title'])
        ).map(employee => ({
          name: employeeName(employee), jobTitle: clean(employee['Job Title']), location,
          status: clean(employee['Position Status']) || 'Active', hireDate: employeeHireDate(employee),
          terminationDate: '', terminationType: '',
        }));
        const terminatedTechnicians = technicianEvents.filter(event => event.location === location);
        const denominator = activeTechnicians.length + terminatedTechnicians.length;
        return {
          location,
          denominator,
          terminations: terminatedTechnicians.length,
          turnoverRate: turnoverRate(terminatedTechnicians.length, denominator),
          members: [
            ...activeTechnicians,
            ...terminatedTechnicians.map(event => ({
              name: event.name, jobTitle: event.jobTitle, location, status: 'Terminated',
              hireDate: event.hireDate, terminationDate: event.terminationDate, terminationType: event.type,
            })),
          ],
        };
      });
      const apprenticeInternTechnicianLocations = locations.map((locationRow) => {
        const location = locationRow.location;
        const activeTechnicians = activeAndLeave.filter(employee =>
          canonicalTurnoverLocation(employee.Location) === location && isApprenticeInternTechnicianTitle(employee['Job Title'])
        ).map(employee => ({
          name: employeeName(employee), jobTitle: clean(employee['Job Title']), location,
          status: clean(employee['Position Status']) || 'Active', hireDate: employeeHireDate(employee),
          terminationDate: '', terminationType: '',
        }));
        const terminatedTechnicians = apprenticeInternTechnicianEvents.filter(event => event.location === location);
        const denominator = activeTechnicians.length + terminatedTechnicians.length;
        return {
          location,
          denominator,
          terminations: terminatedTechnicians.length,
          turnoverRate: turnoverRate(terminatedTechnicians.length, denominator),
          members: [
            ...activeTechnicians,
            ...terminatedTechnicians.map(event => ({
              name: event.name, jobTitle: event.jobTitle, location, status: 'Terminated',
              hireDate: event.hireDate, terminationDate: event.terminationDate, terminationType: event.type,
            })),
          ],
        };
      });
      const technicianSummary = {
        denominator: technicianLocations.reduce((sum, row) => sum + row.denominator, 0),
        terminations: technicianLocations.reduce((sum, row) => sum + row.terminations, 0),
        voluntary: technicianEvents.filter(event => event.type === 'Voluntary').length,
        involuntary: technicianEvents.filter(event => event.type === 'Involuntary').length,
      };
      technicianSummary.turnoverRate = turnoverRate(technicianSummary.terminations, technicianSummary.denominator);
      technicianSummary.members = technicianLocations.flatMap(row => row.members);
      const apprenticeInternTechnicianSummary = {
        denominator: apprenticeInternTechnicianLocations.reduce((sum, row) => sum + row.denominator, 0),
        terminations: apprenticeInternTechnicianLocations.reduce((sum, row) => sum + row.terminations, 0),
        voluntary: apprenticeInternTechnicianEvents.filter(event => event.type === 'Voluntary').length,
        involuntary: apprenticeInternTechnicianEvents.filter(event => event.type === 'Involuntary').length,
      };
      apprenticeInternTechnicianSummary.turnoverRate = turnoverRate(apprenticeInternTechnicianSummary.terminations, apprenticeInternTechnicianSummary.denominator);
      apprenticeInternTechnicianSummary.members = apprenticeInternTechnicianLocations.flatMap(row => row.members);

      const criticalEvents = datedEvents.filter(event => {
        const employee = employeeByName.get(normalize(event.name));
        return Number(employee?.['Termination Reassigned Direct Reports'] || 0) > 0 || isManagementTitle(event.jobTitle || employee?.['Job Title']);
      }).map(event => {
        const former = employeeByName.get(normalize(event.name)) || {};
        const terminationDate = event.terminationDate;
        const confirmedDisposition = CRITICAL_ROLE_DISPOSITIONS_2026.get(normalize(event.name));
        if (confirmedDisposition) return { ...event, ...confirmedDisposition, replacementDate: '' };
        const replacementName = [clean(former['Termination Replacement Manager First Name']), clean(former['Termination Replacement Manager Last Name'])].filter(Boolean).join(' ');
        const positionDisposition = former['Termination Position Disposition'];
        if (positionDisposition?.type === 'same_position_replacement') {
          const replacementDate = dateOnly(positionDisposition.replacementEffectiveDate);
          return {
            ...event,
            replacement: clean(positionDisposition.replacementEmployeeName) || 'Confirmed replacement',
            replacementDate,
            vacancyDays: replacementDate ? daysBetween(terminationDate, replacementDate) : null,
            replacementStatus: 'Same-position replacement confirmed',
          };
        }
        if (positionDisposition?.type === 'interim_coverage' || positionDisposition?.type === 'recruiting_open') {
          return {
            ...event,
            replacement: replacementName,
            replacementDate: '',
            vacancyDays: terminationDate ? daysBetween(terminationDate, analysisAsOf) : null,
            replacementStatus: positionDisposition.type === 'interim_coverage'
              ? `Open at year-end — ${replacementName || 'assigned supervisor'} provides interim coverage`
              : `Open at year-end — recruiting/open position; ${replacementName || 'assigned supervisor'} manages direct reports`,
          };
        }
        if (positionDisposition?.type === 'responsibilities_redistributed' || positionDisposition?.type === 'position_eliminated') {
          return {
            ...event,
            replacement: '',
            replacementDate: terminationDate,
            vacancyDays: 0,
            replacementStatus: positionDisposition.type === 'position_eliminated' ? 'Closed — position eliminated' : 'Closed — responsibilities redistributed; no same-position replacement',
          };
        }
        if (['philip barnhart', 'phil barnhart'].includes(normalize(event.name))) {
          return {
            ...event,
            replacement: 'No same-role replacement identified',
            replacementDate: '',
            vacancyDays: terminationDate ? daysBetween(terminationDate, analysisAsOf) : null,
            replacementStatus: `Open at year-end — ${replacementName || 'Mike Morrison'} provides management coverage only; not a same-role replacement`,
          };
        }
        if (replacementName) return { ...event, replacement: replacementName, replacementDate: '', vacancyDays: terminationDate ? daysBetween(terminationDate, analysisAsOf) : null, replacementStatus: 'Open at year-end — direct reports reassigned; same-position replacement not confirmed' };
        const titleKey = normalize(event.jobTitle || former['Job Title']);
        const location = canonicalTurnoverLocation(event.location || former.Location);
        const hireReplacement = employees
          .filter(candidate => !isTerminated(candidate) && normalize(candidate['Job Title']) === titleKey && canonicalTurnoverLocation(candidate.Location) === location && employeeHireDate(candidate) > terminationDate)
          .sort((a, b) => employeeHireDate(a).localeCompare(employeeHireDate(b)))[0];
        if (hireReplacement) {
          const replacementDate = employeeHireDate(hireReplacement);
          return { ...event, replacement: employeeName(hireReplacement), replacementDate, vacancyDays: daysBetween(terminationDate, replacementDate), replacementStatus: 'External/new-hire replacement matched' };
        }
        const changeReplacement = employmentChanges
          .filter(record => dateOnly(record.effectiveDate) > terminationDate && (record.changes || []).some(change => normalize(change?.to) === titleKey))
          .sort((a, b) => dateOnly(a.effectiveDate).localeCompare(dateOnly(b.effectiveDate)))[0];
        if (changeReplacement) {
          const replacement = employees.find(candidate => String(candidate._id) === clean(changeReplacement.employeeId));
          const replacementDate = dateOnly(changeReplacement.effectiveDate);
          return { ...event, replacement: employeeName(replacement) || clean(changeReplacement.employeeName) || 'Employee not matched', replacementDate, vacancyDays: daysBetween(terminationDate, replacementDate), replacementStatus: 'Internal employment-change replacement matched' };
        }
        const currentIncumbent = employees.find(candidate => !isTerminated(candidate) && normalize(candidate['Job Title']) === titleKey && canonicalTurnoverLocation(candidate.Location) === location);
        if (currentIncumbent) return { ...event, replacement: employeeName(currentIncumbent), replacementDate: '', vacancyDays: null, replacementStatus: 'Role appears covered; effective date needs review' };
        return { ...event, replacement: '', replacementDate: '', vacancyDays: terminationDate ? daysBetween(terminationDate, analysisAsOf) : null, replacementStatus: 'Open at year-end under current assumption' };
      });
      const knownVacancyDays = criticalEvents.map(event => event.vacancyDays).filter(Number.isFinite);
      const openCriticalRoles = criticalEvents.filter(event => event.replacementStatus.startsWith('Open at year-end')).length;
      const averageVacancyDays = knownVacancyDays.length ? Math.round(knownVacancyDays.reduce((sum, value) => sum + value, 0) / knownVacancyDays.length) : 0;

      const componentScores = {
        totalTurnover: scoreByUpperBounds(summary.totalRate, [[15, 100], [17, 95], [20, 90], [23, 85], [25, 80], [30, 70], [1000, 55]]),
        voluntaryTurnover: scoreByUpperBounds(summary.voluntaryRate, [[8, 100], [10, 95], [12, 90], [14, 85], [16, 80], [20, 70], [1000, 55]]),
        earlyTurnover: scoreByUpperBounds(early365Share, [[20, 100], [30, 95], [40, 90], [50, 85], [58, 80], [65, 70], [1000, 55]]),
        locationStability: Math.max(45, 100 - highTurnoverLocations.length * 10),
        technicianRetention: scoreByUpperBounds(technicianSummary.turnoverRate, [[16.5, 100], [20, 95], [25, 85], [28, 80], [35, 70], [1000, 55]]),
        criticalPositionStability: criticalEvents.length === 0 ? 100 : Math.max(45, 100 - openCriticalRoles * 15 - (averageVacancyDays > 90 ? 15 : averageVacancyDays > 60 ? 10 : averageVacancyDays > 30 ? 5 : 0)),
      };
      const preliminaryScore = Math.round(componentScores.totalTurnover * 0.25 + componentScores.voluntaryTurnover * 0.20 + componentScores.earlyTurnover * 0.20 + componentScores.locationStability * 0.10 + componentScores.technicianRetention * 0.15 + componentScores.criticalPositionStability * 0.10);
      const scoreLabel = preliminaryScore >= 85 ? 'Strong' : preliminaryScore >= 75 ? 'Meets Royal Standard' : preliminaryScore >= 60 ? 'Improvement Needed' : 'Priority Attention';

      return res.json({
        year: 2026, status: 'Preliminary — Myra Review', analysisAsOf, assumption: 'No additional 2026 employee departures are assumed after the current system record.',
        preliminaryScore, scoreLabel, royalStandard: 75,
        summary, locations, turnoverEvents: datedEvents, unclassified,
        voluntarySurvey: {
          asOf: '2026-12-11',
          responses: 13,
          eligibleVoluntaryDepartures: summary.voluntary,
          responseRate: summary.voluntary ? Math.round(13 / summary.voluntary * 1000) / 10 : 0,
          wouldRejoin: 9,
          managementCommunicationConcerns: 4,
          payBenefitConcerns: 5,
          roleCareerWorkloadConcerns: 4,
          trainingGenerallySufficient: 13,
          grandRapidsResponses: 5,
          grandRapidsManagementConcerns: 3,
          longTenuredResponses: 3,
          longTenuredManagementConcerns: 2,
          methodology: 'Themes are coded from written responses. One response may appear in more than one theme. Results are directional because the survey covers only part of the voluntary-termination population.',
        },
        earlyTurnover: { measurableTerminations: measurableTerminations.length, incompleteRecords: incompleteTenureRecords, tenureDistribution, within90Days: early90.length, within90DaysShare: early90Share, withinOneYear: early365.length, withinOneYearShare: early365Share, employeesWithin90Days: early90, employeesWithinOneYear: early365 },
        locationStability: {
          threshold: 20,
          highTurnoverLocations,
          technicianDefinition: 'Trailer Mechanic / Technician, Truck Upfit Specialist, Sr. Upfit Specialist, and Van Upfitter. Apprentice and intern technicians are excluded from this group.',
          technicianSummary,
          technicianLocations,
          apprenticeInternTechnicianDefinition: 'Technician job titles containing Apprentice or Intern.',
          apprenticeInternTechnicianSummary,
          apprenticeInternTechnicianLocations,
        },
        technicianRetention: {
          turnoverRate: technicianSummary.turnoverRate,
          terminations: technicianSummary.terminations,
          denominator: technicianSummary.denominator,
          voluntary: technicianSummary.voluntary,
          involuntary: technicianSummary.involuntary,
          apprenticeInternTurnoverRate: apprenticeInternTechnicianSummary.turnoverRate,
          apprenticeInternTerminations: apprenticeInternTechnicianSummary.terminations,
          apprenticeInternDenominator: apprenticeInternTechnicianSummary.denominator,
          apprenticeInternVoluntary: apprenticeInternTechnicianSummary.voluntary,
          apprenticeInternInvoluntary: apprenticeInternTechnicianSummary.involuntary,
          benchmark: {
            dieselShopOverall: 16.5,
            understaffedDieselShops: 18.1,
            truckDealerExperiencedTechnician: 19,
            truckDealerAllTechnicians: 28,
            apprenticeTrainee: 34,
          },
          assessment: technicianSummary.turnoverRate <= 16.5 ? 'Strong' : technicianSummary.turnoverRate <= 20 ? 'Favorable' : technicianSummary.turnoverRate <= 25 ? 'Moderate Retention Concern' : technicianSummary.turnoverRate <= 28 ? 'Near Truck-Dealer Benchmark' : 'Improvement Needed',
        },
        criticalPositions: { definition: 'Manager and above, identified by managed direct reports or management-level title evidence.', totalDepartures: criticalEvents.length, openAtYearEnd: openCriticalRoles, averageVacancyDays, events: criticalEvents },
        componentScores: [
          { id: 'total-turnover', label: 'Total Turnover', weight: 25, score: componentScores.totalTurnover, value: `${summary.totalRate.toFixed(1)}%`, note: `${summary.total} valid turnover events in an employee base of ${summary.denominator}.`, scoringRule: '≤15%=100; >15–17%=95; >17–20%=90; >20–23%=85; >23–25%=80; >25–30%=70; >30%=55', detailTarget: 'total-turnover-detail' },
          { id: 'voluntary-turnover', label: 'Voluntary Turnover', weight: 20, score: componentScores.voluntaryTurnover, value: `${summary.voluntaryRate.toFixed(1)}%`, note: `${summary.voluntary} voluntary departures; ${summary.involuntary} involuntary departures.`, scoringRule: '≤8%=100; >8–10%=95; >10–12%=90; >12–14%=85; >14–16%=80; >16–20%=70; >20%=55', detailTarget: 'voluntary-turnover-detail' },
          { id: 'early-turnover', label: 'Early Turnover', weight: 20, score: componentScores.earlyTurnover, value: `${early365Share.toFixed(1)}%`, note: `${early365.length} of ${measurableTerminations.length} measurable turnover records occurred within one year.`, scoringRule: '≤20%=100; >20–30%=95; >30–40%=90; >40–50%=85; >50–58%=80; >58–65%=70; >65%=55', detailTarget: 'early-turnover-detail' },
          { id: 'location-stability', label: 'Location Stability', weight: 10, score: componentScores.locationStability, value: `${highTurnoverLocations.length} location${highTurnoverLocations.length === 1 ? '' : 's'}`, note: `${highTurnoverLocations.length} locations are above the 20% review threshold.`, scoringRule: '100 points less 10 points for each location above 20%; minimum 45', detailTarget: 'location-stability-detail' },
          { id: 'technician-retention', label: 'Technician Retention', weight: 15, score: componentScores.technicianRetention, value: `${technicianSummary.turnoverRate.toFixed(1)}%`, note: `${technicianSummary.terminations} departures (${technicianSummary.voluntary} voluntary; ${technicianSummary.involuntary} involuntary) in an employee base of ${technicianSummary.denominator}.`, scoringRule: '≤16.5%=100; >16.5–20%=95; >20–25%=85; >25–28%=80; >28–35%=70; >35%=55', detailTarget: 'technician-retention-detail' },
          { id: 'critical-position-stability', label: 'Critical-Position Stability', weight: 10, score: componentScores.criticalPositionStability, value: `${openCriticalRoles} open`, note: `${criticalEvents.length} management-level departures identified; average matched vacancy ${averageVacancyDays} days.`, scoringRule: 'Starts at 100; deductions apply for open year-end roles and average vacancy above 30/60/90 days; minimum 45', detailTarget: 'critical-position-detail' },
        ],
        calculationNotes: [
          'The annual employee base includes current Active and Leave employees plus valid voluntary and involuntary terminations recorded for the year. Leave-status employees remain in the base and are not counted as turnover.',
          'Retired, deceased, pre-employment cancellations, and test accounts are excluded from both turnover events and the employee base.',
          'Early-turnover percentages use only termination records with both a Hire Date and Termination Date; incomplete tenure records are excluded from the early-turnover denominator.',
          'Technician / Upfitter turnover combines Trailer Mechanic / Technician, Truck Upfit Specialist, Sr. Upfit Specialist, and Van Upfitter. Apprentice and Intern Technician roles are calculated separately.',
          'Management coverage or reassignment of direct reports does not establish a same-role replacement. Only a confirmed same-role successor closes a vacancy; eliminated positions and internally consolidated responsibilities remain documented but are not counted as open vacancies.',
          'Historical successor matches use job title, location, and available effective dates. Any match without sufficient effective-date evidence remains subject to administrator review.',
        ],
      });
    } catch (error) {
      console.error('Workforce Stability assessment failed:', error);
      return res.status(500).json({ error: 'Unable to build the Workforce Stability analysis.' });
    } finally {
      await client.close().catch(() => {});
    }
  });

  router.get('/annual-assessment/2026/talent-readiness/bench-strength', archivedSection('benchStrength'), async (req, res) => {
    if (clean(req.adminSession?.email).toLowerCase() !== 'myu@royaltrailersales.com') {
      return res.status(403).json({ error: 'The 2026 Annual Assessment is currently a private draft for Myra Yu.' });
    }
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);

      const [employees, employmentChanges] = await Promise.all([
        db.collection('employees').find({}).toArray(),
        db.collection('employee_hr_employment_change').find({}).toArray(),
      ]);
      const active = employees.filter(employee => {
        const status = normalize(employee['Position Status']);
        return !isExcludedTestEmployee(employee) && !isPreEmploymentCancellation(employee) && !isTerminated(employee)
          && (!status || ['active', 'leave'].includes(status));
      });
      const activeNames = new Set(active.map(employee => normalize(employeeName(employee))));
      const directReportCount = new Map();
      active.forEach(employee => {
        const supervisor = normalize([clean(employee['Supervisor First Name']), clean(employee['Supervisor Last Name'])].filter(Boolean).join(' '));
        if (supervisor && activeNames.has(supervisor)) directReportCount.set(supervisor, (directReportCount.get(supervisor) || 0) + 1);
      });
      const managers = active.filter(employee => directReportCount.has(normalize(employeeName(employee))));
      const administrativeSupport = active.filter(employee => {
        const nameKey = normalize(employeeName(employee));
        const department = normalize(employee['Home Department'] || employee.Department);
        const title = normalize(employee['Job Title']);
        return !directReportCount.has(nameKey) && (department === 'office admin' || department.includes('office admin'))
          && !/(cleaner|maintenance|janitor|custod)/.test(title);
      });
      const averageSpan = managers.length ? Math.round([...directReportCount.values()].reduce((sum, value) => sum + value, 0) / managers.length * 10) / 10 : 0;
      const managementShare = percent(managers.length, active.length);
      const administrativeShare = percent(administrativeSupport.length, active.length);
      const organizationScore = managementShare >= 10 && managementShare <= 17 && administrativeShare <= 10 && averageSpan >= 5 && averageSpan <= 10
        ? 90 : managementShare >= 7 && managementShare <= 20 && administrativeShare <= 15 && averageSpan >= 4 && averageSpan <= 12 ? 80 : 65;

      const ageByName = new Map(AGE_ROSTER_2026.map(row => [normalize(row.name), ageOnDate(row.birthDate)]));
      const technicianRows = active.filter(employee => isTechnicianTurnoverTitle(employee['Job Title'])).map(employee => ({
        name: employeeName(employee),
        jobTitle: clean(employee['Job Title']),
        location: canonicalTurnoverLocation(employee.Location),
        age: ageByName.get(normalize(employeeName(employee))) ?? null,
      }));
      const apprenticeRows = active.filter(employee => isApprenticeInternTechnicianTitle(employee['Job Title'])).map(employee => ({
        name: employeeName(employee),
        jobTitle: clean(employee['Job Title']),
        location: canonicalTurnoverLocation(employee.Location),
        age: ageByName.get(normalize(employeeName(employee))) ?? null,
      }));
      const technicianFacilityLocations = ['Cleveland', 'Dearborn', 'Gaylord', 'Grand Rapids', 'Hudsonville', 'Warren', 'Wixom'];
      const technicianLocations = technicianFacilityLocations.map(location => {
        const technicians = technicianRows.filter(row => row.location === location);
        const apprentices = apprenticeRows.filter(row => row.location === location);
        const ages = technicians.map(row => row.age).filter(Number.isFinite);
        const ageBands = {
          under35: ages.filter(age => age < 35).length,
          age35to49: ages.filter(age => age >= 35 && age <= 49).length,
          age50to59: ages.filter(age => age >= 50 && age <= 59).length,
          age60plus: ages.filter(age => age >= 60).length,
        };
        return {
          location, technicians: technicians.length, apprentices: apprentices.length,
          medianAge: median(ages), ageKnown: ages.length, age60plusShare: percent(ageBands.age60plus, ages.length),
          ageBands, members: technicians, apprenticeMembers: apprentices,
        };
      });
      const locationsWithFewerThanThree = technicianLocations.filter(row => row.technicians < 3).length;
      const technicianAges = technicianRows.map(row => row.age).filter(Number.isFinite);
      const technician60plus = technicianAges.filter(age => age >= 60).length;
      const technician60plusShare = percent(technician60plus, technicianAges.length);
      const technicianScore = Math.max(55, 100 - locationsWithFewerThanThree * 5 - (technician60plusShare > 20 ? 10 : technician60plusShare > 12 ? 5 : 0));

      const titleChanges2026 = employmentChanges.flatMap(record => {
        const effectiveDate = dateOnly(record.effectiveDate);
        if (!effectiveDate.startsWith('2026-')) return [];
        return (Array.isArray(record.changes) ? record.changes : []).filter(change => normalize(change?.field) === 'job title').map(change => ({
          employeeId: clean(record.employeeId), employeeName: clean(record.employeeName), effectiveDate,
          from: clean(change.from), to: clean(change.to), reason: clean(record.reason),
        }));
      });
      const conversions = titleChanges2026.filter(change => isApprenticeInternTechnicianTitle(change.from) && isTechnicianTurnoverTitle(change.to));
      // Administrator-confirmed historical conversion. The archived 2026 form
      // records Gavin entering the Intern Technician program, while the formal
      // roster retains Trailer Mechanic / Technician as his job title.
      if (!conversions.some(change => normalize(change.employeeName) === 'gavin chapman')) {
        conversions.push({
          employeeId: '', employeeName: 'Gavin Chapman', effectiveDate: '2026-07-27',
          from: 'Apprentice / Intern Technician', to: 'Trailer Mechanic / Technician',
          reason: 'Administrator-confirmed 2026 Apprentice-to-Technician conversion',
        });
      }
      const terminatedApprentices = employees.filter(employee => {
        const terminationDate = dateOnly(employee['Termination Date']);
        return terminationDate.startsWith('2026-') && isApprenticeInternTechnicianTitle(employee['Job Title']) && !isExcludedTestEmployee(employee);
      }).map(employee => ({ name: employeeName(employee), jobTitle: clean(employee['Job Title']), location: canonicalTurnoverLocation(employee.Location), terminationDate: dateOnly(employee['Termination Date']), terminationType: clean(employee['Termination Type']) || 'Not Recorded' }));
      const pipelinePopulation = apprenticeRows.length + conversions.length + terminatedApprentices.length;
      const resolvedOutcomes = conversions.length + terminatedApprentices.length;
      const resolvedConversionRate = percent(conversions.length, resolvedOutcomes);
      const overallPipelineProgressRate = percent(conversions.length, pipelinePopulation);
      const apprenticeScore = conversions.length === 0 ? 60 : resolvedConversionRate >= 75 ? 100 : resolvedConversionRate >= 60 ? 95 : resolvedConversionRate >= 40 ? 85 : resolvedConversionRate >= 25 ? 75 : 65;
      const overallScore = organizationScore;
      const trainingCompletionScore = 90;
      const workforceAgeScore = 80;
      const internalMobilityScore = 75;
      const talentReadinessScore = Math.round(
        trainingCompletionScore * 0.25
        + workforceAgeScore * 0.30
        + overallScore * 0.25
        + internalMobilityScore * 0.20,
      );
      const archivedEmploymentChanges = EMPLOYMENT_CHANGE_ARCHIVE_2026
        .filter(record => !isExcludedTestName(record.employeeName))
        .map(classifyArchivedEmploymentChange);
      const archivedChangeKeys = new Set(archivedEmploymentChanges.map(record => `${normalize(record.employeeName)}|${record.effectiveDate}`));
      const systemEmploymentChanges = employmentChanges
        .filter(record => dateOnly(record.effectiveDate).startsWith('2026-') && !isExcludedTestName(record.employeeName))
        .map(classifyEmploymentChange)
        .filter(record => !archivedChangeKeys.has(`${normalize(record.employeeName)}|${record.effectiveDate}`))
        .map(record => ({ ...record, source: 'HR Platform record not present in the December 11 archive' }));
      const classifiedEmploymentChanges = [...archivedEmploymentChanges, ...systemEmploymentChanges]
        .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.employeeName.localeCompare(b.employeeName));
      const mobilityCategories = [
        { id: 'compensation_benefits', label: 'Compensation & Benefit Adjustments', description: 'Pay, insurance, or 401(k) changes without a documented organizational move.' },
        { id: 'lateral_movement', label: 'Lateral Role / Department / Location Changes', description: 'Job-title, department, location, or supervisor changes that do not increase the documented role level.' },
        { id: 'promotion', label: 'Documented Promotions', description: 'Explicit promotions or title changes that move to a higher documented responsibility level.' },
        { id: 'other', label: 'Other Employment Changes', description: 'Records that do not contain enough structured information for the three principal categories.' },
      ].map(category => ({ ...category, records: classifiedEmploymentChanges.filter(record => record.category === category.id) }));

      return res.json({
        asOf: '2026-12-31', overallScore, benchStrengthScore: overallScore,
        talentReadinessScore,
        componentScores: {
          trainingCompletion: trainingCompletionScore,
          workforceAge: workforceAgeScore,
          benchStrength: overallScore,
          internalMobility: internalMobilityScore,
        },
        organization: {
          score: organizationScore, activeEmployees: active.length, managers: managers.length, managementShare,
          administrativeSupport: administrativeSupport.length, administrativeShare, averageDirectReports: averageSpan,
          managerList: managers.map(employee => ({ name: employeeName(employee), jobTitle: clean(employee['Job Title']), location: canonicalTurnoverLocation(employee.Location), directReports: directReportCount.get(normalize(employeeName(employee))) || 0 })),
          administrativeList: administrativeSupport.map(employee => ({ name: employeeName(employee), jobTitle: clean(employee['Job Title']), location: canonicalTurnoverLocation(employee.Location) })),
          definition: 'Management-level positions are current employees with at least one active or leave-status direct report. Administrative support is the non-management Office/Admin population, excluding cleaner and maintenance roles.',
          scoringStandard: 'A balanced structure scores 90 when management is 10%–17% of the workforce, administrative support is no more than 10%, and the average span is 5–10 direct reports.',
        },
        technicianCapacity: {
          score: technicianScore, technicians: technicianRows.length, apprentices: apprenticeRows.length,
          medianAge: median(technicianAges), ageKnown: technicianAges.length, age60plus: technician60plus,
          age60plusShare: technician60plusShare, locationsWithFewerThanThree, locations: technicianLocations,
          definition: 'Experienced Technician combines Trailer Mechanic / Technician, Truck Upfit Specialist, Sr. Upfit Specialist, and Van Upfitter. Apprentice and Intern Technician roles are shown separately.',
        },
        apprenticePipeline: {
          score: apprenticeScore, conversions: conversions.length, currentApprentices: apprenticeRows.length,
          terminatedApprentices: terminatedApprentices.length, pipelinePopulation, resolvedOutcomes,
          conversionRate: resolvedConversionRate, resolvedConversionRate, overallPipelineProgressRate,
          conversionRecords: conversions, currentApprenticeMembers: apprenticeRows, terminatedApprenticeMembers: terminatedApprentices,
          definition: 'The primary conversion rate uses resolved outcomes only: converted apprentices divided by converted plus departed apprentices. Current apprentices remain in development and are shown separately. Overall pipeline progress equals converted apprentices divided by the full pipeline population.',
        },
        internalMobility: {
          score: internalMobilityScore,
          totalRecords: classifiedEmploymentChanges.length,
          categories: mobilityCategories,
          technicianCareerFramework: [
            { level: 'Apprentice Technician', keyDifference: 'Learns and performs defined work under supervision.', recommendedDevelopmentTime: '12–24 months', purpose: '', technicalScope: 'Foundational safety, tools, inspections, and repairs with close review.', developmentResponsibility: '', advancementEvidence: 'Safe work, training completion, attendance, quality, and readiness for independent work.' },
            { level: 'Technician', keyDifference: 'Works independently on standard jobs.', recommendedDevelopmentTime: '24–36 months', purpose: '', technicalScope: 'Routine diagnosis, maintenance, and repair; escalates complex work.', developmentResponsibility: '', advancementEvidence: 'Independent productivity, repair quality, certifications, diagnostics, and safety.' },
            { level: 'Senior Technician', keyDifference: 'Serves as the first technical escalation point for complex work.', recommendedDevelopmentTime: '24–48 months', purpose: '', technicalScope: 'Advanced diagnosis and difficult repairs; provides shop-level technical expertise without formal people-development responsibility.', developmentResponsibility: '', advancementEvidence: 'Advanced technical results, quality leadership, certification depth, and broad system knowledge.' },
            { level: 'Master Technician', keyDifference: 'First level with formal employee-development responsibility.', recommendedDevelopmentTime: 'Annual qualification review', purpose: '', technicalScope: 'Highest-level diagnosis, technical standards, employee development, readiness assessment, skill sign-off, and knowledge transfer.', developmentResponsibility: '', advancementEvidence: 'Recognized mastery, trainer capability, repeatable employee development, and readiness for a future Service Manager pathway.' },
          ],
          dataSource: '2026 Employment Status Change Jotform archive exported December 11, 2026, supplemented by later HR Platform records not already present in the archive.',
          classificationNote: 'Each 2026 Employment Change record is counted once. Test accounts are excluded. Classification priority is Promotion, then Lateral Movement, then Compensation & Benefits, then Other, so a promotion with an associated pay change is not double-counted.',
          scoringStandard: '75 reflects a documented foundation of promotions, lateral movement, and Apprentice-to-Technician conversions, while recognizing that the formal multi-level technician career path and repeatable internal advancement process are not yet fully implemented.',
        },
        scoring: [
          { label: 'Management Structure Balance', weight: 100, score: organizationScore },
        ],
      });
    } catch (error) {
      console.error('Management & Technical Bench Strength analysis failed:', error);
      return res.status(500).json({ error: 'Unable to build the Management & Technical Bench Strength analysis.' });
    } finally {
      await client.close().catch(() => {});
    }
  });

  router.put('/workforce-activity/previous-month-visibility', async (req, res) => {
    if (clean(req.adminSession?.email).toLowerCase() !== 'myu@royaltrailersales.com') {
      return res.status(403).json({ error: 'Only Myra Yu can change the shared previous-month display.' });
    }
    if (typeof req.body?.hidden !== 'boolean') {
      return res.status(400).json({ error: 'Select whether the previous month should be hidden.' });
    }
    const client = createClient();
    try {
      await client.connect();
      const currentMonth = easternMonthKey();
      const updatedAt = new Date();
      await client.db(databaseName).collection('executive_dashboard_settings').updateOne(
        { _id: 'previous-month-workforce-visibility' },
        {
          $set: {
            hidden: req.body.hidden,
            month: currentMonth,
            updatedAt,
            updatedBy: clean(req.adminSession?.email).toLowerCase(),
          },
        },
        { upsert: true },
      );
      return res.json({ hidden: req.body.hidden, month: currentMonth, updatedAt });
    } catch (error) {
      console.error('Unable to update Executive Intelligence month visibility:', error);
      return res.status(500).json({ error: 'The shared month visibility setting could not be updated.' });
    } finally {
      await client.close();
    }
  });

  router.get('/turnover/parts-service-job-titles', async (req, res) => {
    const year = Number(req.query.year || 2026);
    if (!Number.isInteger(year) || year < 2026 || year > 2100) return res.status(400).json({ error: 'Select a valid turnover year.' });
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const [employees, saved] = await Promise.all([
        db.collection('employees').find({}).toArray(),
        db.collection('executive_parts_service_job_titles').find({ year }).toArray(),
      ]);
      const savedByTitle = partsServiceClassificationMap(saved);
      const titleRows = new Map();
      const add = (employee, source) => {
        const location = canonicalTurnoverLocation(employee.Location || employee.location);
        if (!PARTS_SERVICE_FACILITIES.has(location)) return;
        const jobTitle = clean(employee['Job Title'] || employee.jobTitle);
        const key = normalize(jobTitle);
        if (!key) return;
        const row = titleRows.get(key) || { jobTitle, currentEmployees: new Set(), yearEmployees: new Set(), locations: new Set(), departments: new Set() };
        const name = clean(employee.name) || employeeName(employee) || `${source}-${row.yearEmployees.size + 1}`;
        if (source === 'current') row.currentEmployees.add(name);
        row.yearEmployees.add(name);
        row.locations.add(location);
        const department = clean(employee.department || employee['Home Department'] || employee.Department);
        if (department) row.departments.add(department);
        titleRows.set(key, row);
      };
      employees.filter(employee => !isExcludedTestEmployee(employee) && !isTerminated(employee)).forEach(employee => add(employee, 'current'));
      if (year === 2026) TURNOVER_Q3_2026_EMPLOYEE_BASE.forEach(employee => add(employee, 'history'));
      const rows = [...titleRows.entries()].map(([key, row]) => {
        const savedRecord = saved.find(record => normalize(record.jobTitle) === key);
        return {
          jobTitle: row.jobTitle,
          status: partsServiceClassification(row.jobTitle, savedByTitle),
          currentEmployeeCount: row.currentEmployees.size,
          yearEmployeeCount: row.yearEmployees.size,
          locations: [...row.locations].sort((a, b) => a.localeCompare(b)),
          departments: [...row.departments].sort((a, b) => a.localeCompare(b)),
          source: savedRecord ? 'Administrator decision' : 'System default',
          updatedAt: savedRecord?.updatedAt || null,
          updatedBy: clean(savedRecord?.updatedBy) || null,
        };
      }).sort((a, b) => (a.status === b.status ? a.jobTitle.localeCompare(b.jobTitle) : a.status === 'review' ? -1 : b.status === 'review' ? 1 : a.status.localeCompare(b.status)));
      return res.json({
        year,
        locked: year < Number(easternDateKey().slice(0, 4)),
        canEdit: clean(req.adminSession?.email).toLowerCase() === 'myu@royaltrailersales.com' && year >= Number(easternDateKey().slice(0, 4)),
        counts: rows.reduce((result, row) => { result[row.status] = (result[row.status] || 0) + 1; return result; }, { included: 0, excluded: 0, review: 0 }),
        rows,
      });
    } catch (error) {
      console.error('Unable to load Parts / Service Job Title Manager:', error);
      return res.status(500).json({ error: 'Parts / Service Job Title Manager could not be loaded.' });
    } finally { await client.close(); }
  });

  router.put('/turnover/parts-service-job-titles', async (req, res) => {
    if (clean(req.adminSession?.email).toLowerCase() !== 'myu@royaltrailersales.com') return res.status(403).json({ error: 'Only Myra Yu can change Parts / Service job-title classifications.' });
    const year = Number(req.body?.year || 2026);
    const jobTitle = clean(req.body?.jobTitle);
    const status = clean(req.body?.status).toLowerCase();
    const currentYear = Number(easternDateKey().slice(0, 4));
    if (!Number.isInteger(year) || year < 2026 || year > 2100) return res.status(400).json({ error: 'Select a valid turnover year.' });
    if (year < currentYear) return res.status(409).json({ error: `${year} job-title classifications are locked because the reporting year is closed.` });
    if (!jobTitle || !['included', 'excluded', 'review'].includes(status)) return res.status(400).json({ error: 'Select Included, Excluded, or Review Needed for a valid job title.' });
    const client = createClient();
    try {
      await client.connect();
      const updatedAt = new Date();
      await client.db(databaseName).collection('executive_parts_service_job_titles').updateOne(
        { year, normalizedJobTitle: normalize(jobTitle) },
        { $set: { year, jobTitle, normalizedJobTitle: normalize(jobTitle), status, updatedAt, updatedBy: clean(req.adminSession?.email).toLowerCase() } },
        { upsert: true },
      );
      return res.json({ year, jobTitle, status, updatedAt });
    } catch (error) {
      console.error('Unable to update Parts / Service job-title classification:', error);
      return res.status(500).json({ error: 'The job-title classification could not be updated.' });
    } finally { await client.close(); }
  });

  router.get('/overview', async (req, res) => {
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const today = easternDateKey();
      const archiveRequired = !draftRequested(req) && shouldLoadAnnualSnapshot(2026, req.query?.version, today);
      const annualSnapshot = !archiveRequired
        ? null
        : await loadAnnualSnapshot(db, 2026, req.query?.version).catch(() => null);
      const novemberBackfill = await ensureNovemberSalaryEmploymentChanges(db);
      if (novemberBackfill.inserted || novemberBackfill.updated || novemberBackfill.employeesNotFound.length) console.info('November 1 salary Employment Change reconciliation:', novemberBackfill);
      const injuryDataLive = isInjuryDataLive(today);
      const trainingDataLive = today >= '2027-01-01';
      const [employees, leaves, injuries, changes, newHireRecords, terminationRecords, trainingTopics, trainingRecords, dashboardSettings, partsServiceClassifications] = await Promise.all([
        db.collection('employees').find({}).toArray(),
        db.collection('employee_hr_leave').find({}).toArray(),
        injuryDataLive ? db.collection('work_injury_cases').find({}).toArray() : Promise.resolve([]),
        db.collection('employee_hr_employment_change').find({}).toArray(),
        db.collection('employee_hr_platform').find({}).toArray(),
        db.collection('employee_hr_termination').find({}).toArray(),
        trainingDataLive ? db.collection('monthly_training_topics').find({}).sort({ order: 1, targetDate: 1, name: 1 }).toArray() : Promise.resolve([]),
        trainingDataLive ? db.collection('employee_training').find({}).toArray() : Promise.resolve([]),
        db.collection('executive_dashboard_settings').findOne({ _id: 'previous-month-workforce-visibility' }),
        db.collection('executive_parts_service_job_titles').find({ year: 2026 }).toArray(),
      ]);
      const partsServiceClassificationsByTitle = partsServiceClassificationMap(partsServiceClassifications);
      const confirmedPreEmploymentRecords = employees.filter(employee => CONFIRMED_PRE_EMPLOYMENT_CANCELLATIONS.has(normalize(employeeName(employee))));
      if (confirmedPreEmploymentRecords.length) {
        confirmedPreEmploymentRecords.forEach(employee => { employee['Pre-Employment Cancellation'] = true; });
        await db.collection('employees').updateMany(
          { _id: { $in: confirmedPreEmploymentRecords.map(employee => employee._id) } },
          { $set: { 'Pre-Employment Cancellation': true, 'Pre-Employment Cancellation Reason': 'Candidate withdrew before starting employment', 'Pre-Employment Cancellation Confirmed At': new Date('2026-11-17T00:00:00.000Z') } },
        );
      }
      const activeEmployees = employees.filter(employee => !isExcludedTestEmployee(employee) && !isTerminated(employee) && canonicalTurnoverLocation(employee.Location) !== 'Not Recorded');
      const employeeById = new Map(employees.map(employee => [String(employee._id), employee]));
      const newHireByEmployeeId = new Map(newHireRecords.map(record => [clean(record.employeeId), record]));
      const currentMonth = today.slice(0, 7);
      const previousMonth = previousMonthKey(currentMonth);
      const previousMonthRecordsHidden = dashboardSettings?.month === currentMonth && dashboardSettings?.hidden === true;
      const currentMonthNewHires = employees
        .filter(employee => !isPreEmploymentCancellation(employee) && employeeHireDate(employee).slice(0, 7) === currentMonth)
        .map(employee => {
          const record = newHireByEmployeeId.get(String(employee._id)) || {};
          const tracker = record.fileTracker || {};
          return {
            id: String(employee._id),
            name: employeeName(employee) || 'Name Not Recorded',
            hireDate: employeeHireDate(employee),
            jobTitle: clean(employee['Job Title']) || 'Not Recorded',
            department: clean(employee['Home Department'] || employee.Department) || 'Not Recorded',
            location: clean(employee.Location) || 'Not Recorded',
            employeeStatus: clean(employee['Position Status']) || 'Active',
            onboardingStatus: tracker.finalLockedAt || tracker.confirmedAt ? 'Completed' : tracker.submittedAt ? 'Final Review Needed' : 'In Progress',
          };
        })
        .sort((a, b) => a.hireDate.localeCompare(b.hireDate) || a.name.localeCompare(b.name));
      const currentMonthTerminations = employees
        .filter(employee => !isPreEmploymentCancellation(employee) && dateOnly(employee['Termination Date']).slice(0, 7) === currentMonth)
        .map(employee => {
          return {
            id: String(employee._id),
            name: employeeName(employee) || 'Name Not Recorded',
            terminationDate: dateOnly(employee['Termination Date']),
            jobTitle: clean(employee['Job Title']) || 'Not Recorded',
            department: clean(employee['Home Department'] || employee.Department) || 'Not Recorded',
            location: clean(employee.Location) || 'Not Recorded',
            terminationType: clean(employee['Termination Type'] || terminationRecords.find(record => clean(record.employeeId) === String(employee._id))?.terminationType) || 'Not Recorded',
          };
        })
        .sort((a, b) => a.terminationDate.localeCompare(b.terminationDate) || a.name.localeCompare(b.name));
      const previousMonthNewHires = employees
        .filter(employee => !isPreEmploymentCancellation(employee) && employeeHireDate(employee).slice(0, 7) === previousMonth)
        .map(employee => {
          const record = newHireByEmployeeId.get(String(employee._id)) || {};
          const tracker = record.fileTracker || {};
          return {
            id: String(employee._id),
            name: employeeName(employee) || 'Name Not Recorded',
            hireDate: employeeHireDate(employee),
            jobTitle: clean(employee['Job Title']) || 'Not Recorded',
            department: clean(employee['Home Department'] || employee.Department) || 'Not Recorded',
            location: clean(employee.Location) || 'Not Recorded',
            employeeStatus: clean(employee['Position Status']) || 'Active',
            onboardingStatus: tracker.finalLockedAt || tracker.confirmedAt ? 'Completed' : tracker.submittedAt ? 'Final Review Needed' : 'In Progress',
          };
        })
        .sort((a, b) => a.hireDate.localeCompare(b.hireDate) || a.name.localeCompare(b.name));
      const previousMonthTerminations = employees
        .filter(employee => !isPreEmploymentCancellation(employee) && dateOnly(employee['Termination Date']).slice(0, 7) === previousMonth)
        .map(employee => ({
          id: String(employee._id),
          name: employeeName(employee) || 'Name Not Recorded',
          terminationDate: dateOnly(employee['Termination Date']),
          jobTitle: clean(employee['Job Title']) || 'Not Recorded',
          department: clean(employee['Home Department'] || employee.Department) || 'Not Recorded',
          location: clean(employee.Location) || 'Not Recorded',
          terminationType: clean(employee['Termination Type'] || terminationRecords.find(record => clean(record.employeeId) === String(employee._id))?.terminationType) || 'Not Recorded',
        }))
        .sort((a, b) => a.terminationDate.localeCompare(b.terminationDate) || a.name.localeCompare(b.name));
      const terminationByEmployeeId = new Map(terminationRecords.map(record => [clean(record.employeeId), record]));
      const currentTurnoverEmployees = employees.filter(employee => {
        const status = normalize(employee['Position Status']);
        return !isExcludedTestEmployee(employee) && !isPreEmploymentCancellation(employee)
          && canonicalTurnoverLocation(employee.Location) !== 'Not Recorded'
          && !dateOnly(employee['Termination Date']) && ['active', 'leave'].includes(status);
      });
      const q3TurnoverBase = TURNOVER_Q3_2026.map(row => ({ ...row }));
      const partsServiceQ3ByLocation = new Map([...PARTS_SERVICE_FACILITIES].map(location => [location, { location, denominator: 0, voluntary: 0, involuntary: 0 }]));
      const partsServiceQ3Employees = TURNOVER_Q3_2026_EMPLOYEE_BASE.filter(employee => isPartsServiceFacilityEmployee(employee, partsServiceClassificationsByTitle));
      partsServiceQ3Employees.forEach(employee => {
        const location = canonicalTurnoverLocation(employee.location || employee.Location);
        const row = partsServiceQ3ByLocation.get(location) || { location, denominator: 0, voluntary: 0, involuntary: 0 };
        row.denominator += 1;
        partsServiceQ3ByLocation.set(location, row);
      });
      const partsServiceQ3Events = TURNOVER_Q3_2026_EVENTS.filter(event => isPartsServiceFacilityEmployee(event, partsServiceClassificationsByTitle));
      partsServiceQ3Events.forEach(event => {
        const row = partsServiceQ3ByLocation.get(event.location) || { location: event.location, denominator: 0, voluntary: 0, involuntary: 0 };
        row[event.type.toLowerCase()] += 1;
        partsServiceQ3ByLocation.set(event.location, row);
      });
      const partsServiceQ3Base = [...partsServiceQ3ByLocation.values()].sort((a, b) => a.location.localeCompare(b.location));
      const ytdTurnoverByLocation = new Map(TURNOVER_Q3_2026.map(row => [row.location, { ...row, denominator: row.voluntary + row.involuntary }]));
      const partsServiceYtdByLocation = new Map(partsServiceQ3Base.map(row => [row.location, { ...row, denominator: row.voluntary + row.involuntary }]));
      for (const employee of currentTurnoverEmployees) {
        const location = canonicalTurnoverLocation(employee.Location);
        if (location === 'Not Recorded') continue;
        const row = ytdTurnoverByLocation.get(location) || { location, denominator: 0, voluntary: 0, involuntary: 0 };
        row.denominator += 1;
        ytdTurnoverByLocation.set(location, row);
        if (isPartsServiceFacilityEmployee(employee, partsServiceClassificationsByTitle)) {
          const partsRow = partsServiceYtdByLocation.get(location) || { location, denominator: 0, voluntary: 0, involuntary: 0 };
          partsRow.denominator += 1;
          partsServiceYtdByLocation.set(location, partsRow);
        }
      }
      const unclassifiedTurnovers = [];
      const ytdTurnoverEvents = TURNOVER_Q3_2026_EVENTS.map(event => ({ ...event }));
      const partsServiceYtdEvents = partsServiceQ3Events.map(event => ({ ...event }));
      const q3TerminatedBaseEmployees = TURNOVER_Q3_2026_EMPLOYEE_BASE.filter(employee => employee.status === 'Terminated');
      const ytdBaseEmployees = [
        ...currentTurnoverEmployees.map(turnoverBaseEmployee),
        ...q3TerminatedBaseEmployees,
      ];
      // Keep the completed 2026 reporting year as a stable, auditable annual
      // result after year-end. A future reporting year can be introduced as a
      // separate selectable dataset without changing the archived 2026 result.
      const turnoverYear = 2026;
      const turnoverAsOf = turnover2026AsOf();
      const excludedTurnoverEmployees = {
        deceased: new Set(turnoverYear === 2026 ? TURNOVER_Q3_2026_EXCLUDED_EMPLOYEES.deceased : []),
        retired: new Set(turnoverYear === 2026 ? TURNOVER_Q3_2026_EXCLUDED_EMPLOYEES.retired : []),
      };
      for (const employee of employees) {
        if (isExcludedTestEmployee(employee) || isPreEmploymentCancellation(employee)) continue;
        const terminationDate = dateOnly(employee['Termination Date']);
        if (!terminationDate.startsWith(`${turnoverYear}-`)) continue;
        const terminationType = clean(employee['Termination Type'] || terminationByEmployeeId.get(String(employee._id))?.terminationType);
        const exclusionType = normalize(terminationType || employee['Position Status']);
        if (['deceased', 'dead'].includes(exclusionType)) excludedTurnoverEmployees.deceased.add(employeeName(employee) || 'Name Not Recorded');
        if (exclusionType === 'retired') excludedTurnoverEmployees.retired.add(employeeName(employee) || 'Name Not Recorded');
      }
      for (const employee of employees) {
        if (isExcludedTestEmployee(employee) || isPreEmploymentCancellation(employee)) continue;
        const hireDate = employeeHireDate(employee);
        const terminationDate = dateOnly(employee['Termination Date']);
        if (!terminationDate || terminationDate < '2026-10-01' || terminationDate > turnoverAsOf || (hireDate && terminationDate < hireDate)) continue;
        if (TURNOVER_Q3_2026_INCLUDED_NAMES.has(normalize(employeeName(employee)))) continue;
        const terminationType = clean(employee['Termination Type'] || terminationByEmployeeId.get(String(employee._id))?.terminationType);
        const exclusionType = normalize(terminationType || employee['Position Status']);
        if (['deceased', 'dead'].includes(exclusionType)) {
          excludedTurnoverEmployees.deceased.add(employeeName(employee) || 'Name Not Recorded');
          continue;
        }
        if (exclusionType === 'retired') {
          excludedTurnoverEmployees.retired.add(employeeName(employee) || 'Name Not Recorded');
          continue;
        }
        const location = canonicalTurnoverLocation(employee.Location);
        if (location === 'Not Recorded') continue;
        if (!['Voluntary', 'Involuntary'].includes(terminationType)) {
          unclassifiedTurnovers.push(employeeName(employee) || 'Name Not Recorded');
          continue;
        }
        const row = ytdTurnoverByLocation.get(location) || { location, denominator: 0, voluntary: 0, involuntary: 0 };
        row.denominator += 1;
        row[terminationType.toLowerCase()] += 1;
        ytdTurnoverByLocation.set(location, row);
        const event = { name: employeeName(employee) || 'Name Not Recorded', type: terminationType, location, jobTitle: clean(employee['Job Title']) || 'Not Recorded', terminationDate, period: 'After Q3 2026' };
        ytdTurnoverEvents.push(event);
        ytdBaseEmployees.push(turnoverBaseEmployee({ ...employee, status: 'Terminated' }));
        if (isPartsServiceFacilityEmployee(employee, partsServiceClassificationsByTitle)) {
          const partsRow = partsServiceYtdByLocation.get(location) || { location, denominator: 0, voluntary: 0, involuntary: 0 };
          partsRow.denominator += 1;
          partsRow[terminationType.toLowerCase()] += 1;
          partsServiceYtdByLocation.set(location, partsRow);
          partsServiceYtdEvents.push(event);
        }
      }
      const q3TurnoverRows = turnoverRowsWithRates(q3TurnoverBase);
      const ytdTurnoverRows = turnoverRowsWithRates([...ytdTurnoverByLocation.values()].sort((a, b) => a.location.localeCompare(b.location)));
      const partsServiceQ3Rows = turnoverRowsWithRates(partsServiceQ3Base);
      const partsServiceYtdRows = turnoverRowsWithRates([...partsServiceYtdByLocation.values()].sort((a, b) => a.location.localeCompare(b.location)));
      const currentMonthEmploymentChanges = changes
        .filter(record => dateOnly(record.effectiveDate).slice(0, 7) === currentMonth)
        .map(record => {
          const employee = employeeById.get(clean(record.employeeId)) || {};
          return {
            id: String(record._id),
            employeeId: clean(record.employeeId),
            name: clean(record.employeeName) || employeeName(employee) || 'Name Not Recorded',
            effectiveDate: dateOnly(record.effectiveDate),
            jobTitle: clean(employee['Job Title']) || 'Not Recorded',
            department: clean(employee['Home Department'] || employee.Department) || 'Not Recorded',
            location: clean(employee.Location) || 'Not Recorded',
            changes: employmentChangeDetails(record),
            reason: clean(record.reason) || 'Not Recorded',
          };
        })
        .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.name.localeCompare(b.name));
      const previousMonthEmploymentChanges = changes
        .filter(record => dateOnly(record.effectiveDate).slice(0, 7) === previousMonth)
        .map(record => {
          const employee = employeeById.get(clean(record.employeeId)) || {};
          return {
            id: String(record._id),
            employeeId: clean(record.employeeId),
            name: clean(record.employeeName) || employeeName(employee) || 'Name Not Recorded',
            effectiveDate: dateOnly(record.effectiveDate),
            jobTitle: clean(employee['Job Title']) || 'Not Recorded',
            department: clean(employee['Home Department'] || employee.Department) || 'Not Recorded',
            location: clean(employee.Location) || 'Not Recorded',
            changes: employmentChangeDetails(record),
            reason: clean(record.reason) || 'Not Recorded',
          };
        })
        .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.name.localeCompare(b.name));
      const currentLeaveCases = leaves
        .filter(record => {
          const startDate = dateOnly(record.leaveStartedAt || record.createdAt);
          const endDate = dateOnly(record.actualReturnDate || record.closedAt);
          return record.active === true || startDate.slice(0, 7) === currentMonth || endDate.slice(0, 7) === currentMonth;
        })
        .map(record => {
          const employee = employeeById.get(clean(record.employeeId)) || record.employeeSnapshot || {};
          return {
            id: String(record._id),
            employeeId: clean(record.employeeId),
            name: employeeName(employee) || 'Name Not Recorded',
            leaveStartDate: dateOnly(record.leaveStartedAt || record.createdAt),
            anticipatedReturnDate: dateOnly(record.anticipatedReturnDate),
            actualReturnDate: dateOnly(record.actualReturnDate),
            closedDate: dateOnly(record.closedAt),
            jobTitle: clean(employee['Job Title']) || 'Not Recorded',
            department: clean(employee['Home Department'] || employee.Department) || 'Not Recorded',
            location: clean(employee.Location) || 'Not Recorded',
            companyStatus: clean(employee['Position Status'] || record.employeeStatus) || 'Not Recorded',
            caseStatus: record.active === true ? 'Open' : 'Closed',
          };
        })
        .sort((a, b) => (a.caseStatus === b.caseStatus ? a.leaveStartDate.localeCompare(b.leaveStartDate) : a.caseStatus === 'Open' ? -1 : 1) || a.name.localeCompare(b.name));
      const injuryCaseRow = record => ({
        id: String(record._id),
        name: clean(record.employeeName) || 'Name Not Recorded',
        injuryDate: injuryDateKey(record),
        jobTitle: clean(record.jobTitle) || 'Not Recorded',
        department: clean(record.department) || 'Not Recorded',
        location: clean(record.location) || 'Not Recorded',
        workStatus: clean(record.workStatus === 'Other' ? record.otherWorkStatus : record.workStatus) || 'Pending Medical Evaluation',
        oshaRecordable: clean(record.oshaRecordable) || 'No',
        caseStatus: isOpenInjury(record) ? 'Open' : 'Closed',
      });
      const sortInjuryCases = rows => rows.sort((a, b) => (a.caseStatus === b.caseStatus ? a.injuryDate.localeCompare(b.injuryDate) : a.caseStatus === 'Open' ? -1 : 1) || a.name.localeCompare(b.name));
      const currentInjuryCases = sortInjuryCases(monthlyInjuries(injuries, currentMonth, today).map(injuryCaseRow));
      const injuryYear = currentMonth.slice(0, 4);
      const annualOshaRecordableCases = sortInjuryCases(annualOshaInjuries(injuries, injuryYear, today).map(injuryCaseRow));
      const injuryDataReviewCases = injuryDataReviewRecords(injuries, today).map(injuryCaseRow);
      const currentTrainingTopics = trainingDataLive
        ? trainingTopics.filter(topic => dateOnly(topic.targetDate).slice(0, 7) === currentMonth)
        : [];
      const trainingByEmployeeId = new Map(trainingRecords.map(record => [clean(record.employeeId), record]));
      const trainingPrograms = currentTrainingTopics.map(topic => ({
        id: clean(topic.id),
        name: clean(topic.name) || 'Monthly Training Program',
        targetDate: dateOnly(topic.targetDate),
        courseCount: Array.isArray(topic.courses) ? topic.courses.length : 0,
        assigned: 0,
        completed: 0,
        completionRate: null,
      }));
      const trainingLocations = new Map();
      let trainingAssigned = 0;
      let trainingCompleted = 0;
      if (trainingDataLive && currentTrainingTopics.length) {
        for (const employee of activeEmployees) {
          const location = clean(employee.Location) || 'Not Recorded';
          const record = trainingByEmployeeId.get(String(employee._id)) || {};
          for (const program of trainingPrograms) {
            const topic = currentTrainingTopics.find(item => clean(item.id) === program.id) || {};
            const assignment = record.monthly?.topicAssignments?.[program.id];
            if (assignment?.requirement !== 'Required') continue;
            const courses = Array.isArray(topic.courses) ? topic.courses : [];
            const completed = assignment.completionStatus === 'Finished'
              || Boolean(courses.length && courses.every(course => clean(assignment.courseProgress?.[clean(course.id)]?.completedAt)));
            program.assigned += 1;
            trainingAssigned += 1;
            const locationStats = trainingLocations.get(location) || { location, assigned: 0, completed: 0, completionRate: null };
            locationStats.assigned += 1;
            if (completed) {
              program.completed += 1;
              trainingCompleted += 1;
              locationStats.completed += 1;
            }
            trainingLocations.set(location, locationStats);
          }
        }
      }
      trainingPrograms.forEach(program => { program.completionRate = program.assigned ? Math.round(program.completed / program.assigned * 100) : null; });
      const trainingLocationRows = [...trainingLocations.values()].map(row => ({ ...row, completionRate: row.assigned ? Math.round(row.completed / row.assigned * 100) : null })).sort((a, b) => a.location.localeCompare(b.location));
      const locations = Object.entries(activeEmployees.reduce((result, employee) => {
        const location = clean(employee.Location) || 'Not Recorded';
        result[location] = (result[location] || 0) + 1;
        return result;
      }, {})).sort((a, b) => b[1] - a[1]).map(([location, count]) => ({ location, count }));
      return res.json({
        email: clean(req.adminSession?.email).toLowerCase(),
        generatedAt: new Date(),
        headcount: activeEmployees.length,
        locations,
        employees: activeEmployees
          .map(employee => ({
            id: String(employee._id),
            name: employeeName(employee) || 'Name Not Recorded',
            jobTitle: clean(employee['Job Title']) || 'Not Recorded',
            department: clean(employee['Home Department'] || employee.Department) || 'Not Recorded',
            location: clean(employee.Location) || 'Not Recorded',
            status: clean(employee['Position Status']) || 'Active',
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        currentMonth,
        previousMonth,
        previousMonthRecordsHidden,
        currentMonthNewHires,
        previousMonthNewHires,
        currentMonthTerminations,
        previousMonthTerminations,
        currentMonthEmploymentChanges,
        previousMonthEmploymentChanges,
        currentLeaveCases,
        injuryDataLive,
        injuryLaunchDate: INJURY_PRODUCTION_START,
        currentInjuryCases,
        annualOshaRecordableCases,
        injuryDataReviewCases,
        trainingDataLive,
        trainingLaunchDate: '2027-01-01',
        trainingOverview: {
          programs: trainingPrograms,
          assigned: trainingAssigned,
          completed: trainingCompleted,
          completionRate: trainingAssigned ? Math.round(trainingCompleted / trainingAssigned * 100) : null,
          locations: trainingLocationRows,
        },
        turnover: archiveRequired ? (validSection('overviewTurnover', annualSnapshot?.data?.overviewTurnover) ? structuredClone(annualSnapshot.data.overviewTurnover) : null) : {
          year: turnoverYear,
          q1: { status: 'Not Loaded', label: 'Q1 2026' },
          q2: { status: 'Not Loaded', label: 'Q2 2026' },
          q3: { status: 'Final', label: 'Q3 2026', asOf: '2026-09-30', summary: turnoverSummary(q3TurnoverRows), locations: q3TurnoverRows, events: TURNOVER_Q3_2026_EVENTS, baseEmployees: TURNOVER_Q3_2026_EMPLOYEE_BASE },
          q4: { status: easternDateKey() >= '2026-12-31' ? 'Ready for Review' : 'Pending Quarter End', label: 'Q4 2026' },
          ytd: { status: easternDateKey() >= '2027-01-01' ? 'Draft — Year-End Review' : 'Current', label: easternDateKey() >= '2027-01-01' ? '2026 Annual Draft' : '2026 Year to Date', asOf: turnoverAsOf, summary: turnoverSummary(ytdTurnoverRows), locations: ytdTurnoverRows, events: ytdTurnoverEvents, baseEmployees: ytdBaseEmployees },
          partsService: {
            q3: { status: 'Final', label: 'Q3 2026', asOf: '2026-09-30', summary: turnoverSummary(partsServiceQ3Rows), locations: partsServiceQ3Rows, events: partsServiceQ3Events, baseEmployees: partsServiceQ3Employees },
            ytd: { status: easternDateKey() >= '2027-01-01' ? 'Draft — Year-End Review' : 'Current', label: easternDateKey() >= '2027-01-01' ? '2026 Annual Draft' : '2026 Year to Date', asOf: turnoverAsOf, summary: turnoverSummary(partsServiceYtdRows), locations: partsServiceYtdRows, events: partsServiceYtdEvents, baseEmployees: ytdBaseEmployees.filter(employee => isPartsServiceFacilityEmployee(employee, partsServiceClassificationsByTitle)) },
          },
          excluded: {
            leave: 'Leave-status employees remain in the employee denominator and are not counted as turnover.',
            retiredOrDeceased: 'Retired and deceased employees are excluded from turnover.',
            preEmployment: 'Employees terminated before their Hire Date are excluded.',
          },
          excludedEmployees: {
            deceased: [...excludedTurnoverEmployees.deceased].sort((a, b) => a.localeCompare(b)),
            retired: [...excludedTurnoverEmployees.retired].sort((a, b) => a.localeCompare(b)),
          },
          unclassifiedTurnovers,
        },
        annualAssessmentSnapshot: snapshotMeta(annualSnapshot),
        openLeaveCases: leaves.filter(record => record.active === true).length,
        openInjuryCases: openInjuries(injuries, today).length,
        unfinishedEmploymentChanges: changes.filter(employmentChangeIncomplete).length,
        smartAiEnabled: Boolean(clean(process.env.OPENAI_API_KEY)),
      });
    } catch (error) {
      console.error('Unable to load Executive Intelligence overview:', error);
      return res.status(500).json({ error: 'Executive overview could not be loaded.' });
    } finally { await client.close(); }
  });

  router.get('/workforce-history', async (req, res) => {
    const category = clean(req.query.category);
    const employeeQuery = normalize(req.query.employeeName);
    const dateFrom = dateOnly(req.query.dateFrom);
    const dateTo = dateOnly(req.query.dateTo);
    if (!['new-hire', 'termination', 'employment-change'].includes(category)) return res.status(400).json({ error: 'Select a valid history category.' });
    if ((clean(req.query.dateFrom) && !dateFrom) || (clean(req.query.dateTo) && !dateTo) || (dateFrom && dateTo && dateFrom > dateTo)) return res.status(400).json({ error: 'Enter a valid date range.' });
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const [employees, newHireRecords, terminationRecords, changes] = await Promise.all([
        db.collection('employees').find({}).toArray(),
        db.collection('employee_hr_platform').find({}).toArray(),
        db.collection('employee_hr_termination').find({}).toArray(),
        db.collection('employee_hr_employment_change').find({}).toArray(),
      ]);
      const employeeById = new Map(employees.map(employee => [String(employee._id), employee]));
      const newHireByEmployeeId = new Map(newHireRecords.map(record => [clean(record.employeeId), record]));
      const terminationByEmployeeId = new Map(terminationRecords.map(record => [clean(record.employeeId), record]));
      const nameMatches = value => !employeeQuery || normalize(value).includes(employeeQuery);
      const dateMatches = value => {
        const date = dateOnly(value);
        return Boolean(date && (!dateFrom || date >= dateFrom) && (!dateTo || date <= dateTo));
      };
      let records = [];
      if (category === 'new-hire') {
        records = employees.filter(employee => !isExcludedTestEmployee(employee) && !isPreEmploymentCancellation(employee) && dateMatches(employeeHireDate(employee)) && nameMatches(employeeName(employee))).map(employee => {
          const tracker = newHireByEmployeeId.get(String(employee._id))?.fileTracker || {};
          return {
            id: String(employee._id), employeeName: employeeName(employee) || 'Name Not Recorded', eventDate: employeeHireDate(employee),
            jobTitle: clean(employee['Job Title']) || 'Not Recorded', department: clean(employee['Home Department'] || employee.Department) || 'Not Recorded', location: clean(employee.Location) || 'Not Recorded',
            status: tracker.finalLockedAt || tracker.confirmedAt ? 'Completed' : tracker.submittedAt ? 'Final Review Needed' : 'In Progress', detail: clean(employee['Position Status']) || 'Active',
          };
        });
      } else if (category === 'termination') {
        records = employees.filter(employee => !isExcludedTestEmployee(employee) && !isPreEmploymentCancellation(employee) && dateMatches(employee['Termination Date']) && nameMatches(employeeName(employee))).map(employee => {
          const termination = terminationByEmployeeId.get(String(employee._id)) || {};
          return {
            id: String(employee._id), employeeName: employeeName(employee) || 'Name Not Recorded', eventDate: dateOnly(employee['Termination Date']),
            jobTitle: clean(employee['Job Title']) || 'Not Recorded', department: clean(employee['Home Department'] || employee.Department) || 'Not Recorded', location: clean(employee.Location) || 'Not Recorded',
            status: clean(employee['Termination Type'] || termination.terminationType) || 'Not Recorded', detail: termination.fileTracker?.finalLockedAt ? 'File Tracker Final Reviewed' : 'Termination Follow-up In Progress',
          };
        });
      } else {
        records = changes.filter(record => dateMatches(record.effectiveDate)).map(record => {
          const employee = employeeById.get(clean(record.employeeId)) || record.employeeSnapshot || {};
          const name = clean(record.employeeName) || employeeName(employee) || 'Name Not Recorded';
          return {
            id: String(record._id), employeeName: name, eventDate: dateOnly(record.effectiveDate),
            jobTitle: clean(employee['Job Title']) || 'Not Recorded', department: clean(employee['Home Department'] || employee.Department) || 'Not Recorded', location: clean(employee.Location) || 'Not Recorded',
            status: employmentChangeIncomplete(record) ? 'In Progress' : 'Completed', detail: employmentChangeDetails(record), reason: clean(record.reason) || 'Not Recorded',
          };
        }).filter(record => nameMatches(record.employeeName));
      }
      records.sort((a, b) => b.eventDate.localeCompare(a.eventDate) || a.employeeName.localeCompare(b.employeeName));
      return res.json({ category, count: records.length, records: records.slice(0, 500), truncated: records.length > 500 });
    } catch (error) {
      console.error('Unable to load Executive Intelligence workforce history:', error);
      return res.status(500).json({ error: 'Historical workforce records could not be loaded.' });
    } finally { await client.close(); }
  });

  router.post('/ask', async (req, res) => {
    const question = clean(req.body?.question).slice(0, 500);
    if (question.length < 2) return res.status(400).json({ error: 'Enter a question or reply.' });
    const conversation = (Array.isArray(req.body?.conversation) ? req.body.conversation : [])
      .slice(-6)
      .map(message => ({ role: message?.role === 'assistant' ? 'assistant' : 'user', content: clean(message?.content).slice(0, 1000) }))
      .filter(message => message.content);
    const contextualQuestion = conversation.length
      ? `${conversation.map(message => `${message.role === 'assistant' ? 'Assistant' : 'User'}: ${message.content}`).join('\n')}\nUser follow-up: ${question}`
      : question;
    const client = createClient();
    try {
      await client.connect();
      const db = client.db(databaseName);
      const employees = await db.collection('employees').find({}).toArray();
      const activeEmployees = employees.filter(employee => !isExcludedTestEmployee(employee) && !isTerminated(employee) && canonicalTurnoverLocation(employee.Location) !== 'Not Recorded');
      const q = normalize(contextualQuestion);
      const location = findLocationMatch(activeEmployees, contextualQuestion);
      const currentEmployeeMatches = findEmployeeMatches(employees, question);
      const contextualEmployeeMatches = currentEmployeeMatches.length ? currentEmployeeMatches : findEmployeeMatches(employees, contextualQuestion);
      let response;
      let smartAiError = '';

      if (clean(process.env.OPENAI_API_KEY)) {
        try {
          response = await answerWithSmartAi({ question: contextualQuestion, db, employees, compensationRecord, employmentChangeIncomplete });
        } catch (error) {
          smartAiError = clean(error?.message).slice(0, 180);
          console.error('Smart AI unavailable; using guided assistant fallback:', smartAiError);
        }
      }

      if (response) {
        // Smart AI already produced a source-backed response.
      } else if (location && /employee|people|staff|headcount|team|who works|who is|list|show/.test(q)) {
        const locationEmployees = activeEmployees
          .filter(employee => normalize(employee.Location) === normalize(location))
          .sort((a, b) => employeeName(a).localeCompare(employeeName(b)));
        response = {
          answer: `${location} currently has ${locationEmployees.length} active or leave-status employees.`,
          details: locationEmployees.map(locationEmployeeDetails),
          sources: ['Company App employee roster'],
          dataAsOf: new Date(),
        };
      } else if (/headcount|how many employees|employee count|total employees/.test(q)) {
        const locationCounts = Object.entries(activeEmployees.reduce((result, employee) => {
          const location = clean(employee.Location) || 'Not Recorded'; result[location] = (result[location] || 0) + 1; return result;
        }, {})).sort((a, b) => b[1] - a[1]);
        response = { answer: `Royal currently has ${activeEmployees.length} active or leave-status employees.`, details: locationCounts.map(([label, value]) => `${label}: ${value}`), sources: ['Company App employee roster'], dataAsOf: new Date() };
      } else if (/leave|fmla|medical/.test(q) && !contextualEmployeeMatches.length) {
        const leaves = await db.collection('employee_hr_leave').find({ active: true }).toArray();
        response = { answer: `There are ${leaves.length} open FMLA / ADA / Medical Leave cases.`, details: [], sources: ['HR Platform medical leave cases'], dataAsOf: new Date() };
      } else if (/injury|osha/.test(q) && !contextualEmployeeMatches.length) {
        if (!isInjuryDataLive()) {
          response = { answer: 'The Work-Related Injury platform officially begins January 1, 2027. Any records dated before 2027 are testing data and are excluded from official reporting.', details: [], sources: ['Work-Related Injury platform launch policy'], dataAsOf: new Date() };
        } else {
          const today = easternDateKey();
          const injuries = await db.collection('work_injury_cases').find({}).toArray();
          const requestedYear = q.match(/\b(20\d{2})\b/)?.[1];
          const asksAnnualOsha = Boolean(requestedYear) && /osha|recordable|annual|year/.test(q) && !/open/.test(q);
          if (asksAnnualOsha) {
            const annualCases = annualOshaInjuries(injuries, requestedYear, today);
            response = { answer: `There are ${annualCases.length} official OSHA-recordable cases for ${requestedYear} through ${today}.`, details: [], sources: ['Work-Related Injury platform'], dataAsOf: new Date() };
          } else {
            const openCases = openInjuries(injuries, today);
            const osha = openCases.filter(isOshaRecordable).length;
            response = { answer: `There are ${openCases.length} official open injury cases, including ${osha} marked OSHA recordable.`, details: [], sources: ['Work-Related Injury platform'], dataAsOf: new Date() };
          }
        }
      } else if (/training/.test(q) && !contextualEmployeeMatches.length && easternDateKey() < '2027-01-01') {
        response = { answer: 'The Training platform officially begins January 1, 2027. Any records dated before 2027 are testing data and are excluded from official reporting.', details: [], sources: ['Training platform launch policy'], dataAsOf: new Date() };
      } else {
        const matches = contextualEmployeeMatches;
        if (!matches.length) {
          response = { answer: 'I could not identify an employee from that name. Try the first name, last name, or a longer part of the name.', details: [], sources: [], dataAsOf: new Date() };
        } else if (matches.length > 1) {
          response = { answer: 'More than one employee matched. Please choose one of these employees.', details: matches.slice(0, 8).map(employeeName), sources: ['Company App employee roster'], dataAsOf: new Date() };
        } else {
          const employee = matches[0];
          const id = String(employee._id);
          const [onboarding, changes] = await Promise.all([
            db.collection('employee_hr_platform').findOne({ employeeId: id }),
            db.collection('employee_hr_employment_change').find({ employeeId: id }).sort({ effectiveDate: -1, createdAt: -1 }).toArray(),
          ]);
          const comp = compensationRecord(employeeName(employee));
          const payRate = clean(onboarding?.payRate || employee['Pay Rate']) || (comp?.rate != null ? String(comp.rate) : '');
          const payType = clean(onboarding?.payRateType || employee['Pay Rate Type']) || comp?.payType || clean(employee['Pay Category']);
          const lastPayrollChange = changes.find(record => record.requestedTracking?.payroll === true || (record.changes || []).some(change => /pay|salary|rate/i.test(clean(change.field))));
          const details = [
            `Job Title: ${clean(employee['Job Title']) || 'Not recorded'}`,
            `Location: ${clean(employee.Location) || 'Not recorded'}`,
            `Home Department: ${clean(employee['Home Department'] || employee.Department) || 'Not recorded'}`,
            `Company Status: ${clean(employee['Position Status']) || 'Not recorded'}`,
            `Pay Type: ${payType || 'Not recorded'}`,
            `Current Pay Rate: ${payRate ? money(payRate) : 'Not available in the current structured records'}`,
          ];
          if (lastPayrollChange) {
            details.push(`Last Payroll Change Date: ${clean(lastPayrollChange.effectiveDate || lastPayrollChange.tasks?.payroll?.actionDate) || 'Not recorded'}`);
            details.push(`Change Reason: ${clean(lastPayrollChange.reason) || 'Not recorded'}`);
            details.push('Previous Rate / Increase Amount: Not recorded in this change record');
          } else {
            details.push('Last Pay Increase: No structured payroll-change history was found');
          }
          const sources = ['Company App employee roster'];
          if (onboarding?.payRate) sources.push('HR Platform onboarding record');
          else if (employee['Pay Rate']) sources.push('Company App restricted compensation record');
          if (comp) sources.push(comp.source);
          if (lastPayrollChange) sources.push('HR Platform employment change history');
          response = { answer: `${employeeName(employee)} — executive employee summary`, details, sources, dataAsOf: new Date(), employeeId: id };
        }
      }

      await db.collection('executive_assistant_audit').insertOne({
        askedBy: clean(req.adminSession?.email).toLowerCase(), question, conversationTurns: conversation.length, responseType: response.employeeId ? 'employee' : 'summary', employeeId: response.employeeId || '', sources: response.sources, askedAt: new Date(), readOnly: true,
        assistantMode: response.assistantMode || 'guided-fallback', model: response.model || '', toolsUsed: response.toolsUsed || [], smartAiError,
      });
      response.assistantMode = response.assistantMode || 'guided-fallback';
      return res.json(response);
    } catch (error) {
      console.error('Unable to answer Executive Intelligence question:', error);
      return res.status(500).json({ error: 'The Executive Data Assistant could not answer this question.' });
    } finally { await client.close(); }
  });

  return router;
}

module.exports = { classifyArchivedEmploymentChange, classifyEmploymentChange, compensationRecord, createExecutiveRouter, defaultPartsServiceClassification, employeeHireDate, employmentChangeIncomplete, findEmployeeMatches, findLocationMatch, isPartsServiceFacilityEmployee, isPreEmploymentCancellation, locationEmployeeDetails, partsServiceClassificationMap, shouldLoadAnnualSnapshot, turnover2026AsOf };
