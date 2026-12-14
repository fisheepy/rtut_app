const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyArchivedEmploymentChange, classifyEmploymentChange, compensationRecord, defaultPartsServiceClassification, employeeHireDate, employmentChangeIncomplete, findEmployeeMatches, findLocationMatch, isPartsServiceFacilityEmployee, isPreEmploymentCancellation, locationEmployeeDetails, partsServiceClassificationMap, shouldLoadAnnualSnapshot, turnover2026AsOf } = require('./routes');
const { EXECUTIVE_TOOLS, createToolResolver, extractOutputText } = require('./smartAi');
const employmentChangeArchive2026 = require('./employmentChangeArchive2026.json');

test('uses one effective-date cutoff for every 2026 YTD turnover view', () => {
  assert.equal(turnover2026AsOf('2026-12-14'), '2026-12-14');
  assert.equal(turnover2026AsOf('2026-12-31'), '2026-12-31');
  assert.equal(turnover2026AsOf('2027-01-01'), '2026-12-31');
});

test('keeps the in-progress annual assessment live until the reporting year closes', () => {
  assert.equal(shouldLoadAnnualSnapshot(2026, undefined, '2026-12-14'), false);
  assert.equal(shouldLoadAnnualSnapshot(2026, '1', '2026-12-14'), true);
  assert.equal(shouldLoadAnnualSnapshot(2026, undefined, '2027-01-01'), true);
});

test('classifies each employment change once using promotion-first priority', () => {
  assert.equal(classifyEmploymentChange({ reason: 'Promotion', requestedTracking: { payroll: true }, changes: [{ field: 'Job Title', from: 'Technician', to: 'Senior Technician' }] }).category, 'promotion');
  assert.equal(classifyEmploymentChange({ changes: [{ field: 'Location', from: 'Dearborn', to: 'Warren' }], requestedTracking: { payroll: true } }).category, 'lateral_movement');
  assert.equal(classifyEmploymentChange({ requestedTracking: { insurance: true }, changes: [] }).category, 'compensation_benefits');
  assert.equal(classifyEmploymentChange({ reason: 'Administrative note', changes: [] }).category, 'other');
  const correction = classifyEmploymentChange({ employeeName: 'Mark Nash', effectiveDate: '2026-12-08', changes: [{ field: 'Job Title', from: 'Technician', to: 'Trailer Mechanic/Technician' }] });
  assert.equal(correction.category, 'other');
  assert.equal(correction.reason, 'System Data Correction');
});

test('classifies the 2026 form archive without treating every title change as promotion', () => {
  assert.equal(classifyArchivedEmploymentChange({ employeeName: 'Ted Cooper', jobTitle: 'General Manager', flags: { jobTitle: true, salary: true }, oldInformation: 'Parts Manager', newInformation: 'General Manager', reason: 'Promotion from Parts Manager to General manager' }).category, 'promotion');
  assert.equal(classifyArchivedEmploymentChange({ employeeName: 'Dennis Whisman', jobTitle: 'Inside Parts Sales', flags: { jobTitle: true, department: true }, oldInformation: 'Inside Parts Sales', newInformation: 'Service Writer', reason: 'Lateral move to fill an open position' }).category, 'lateral_movement');
  assert.equal(classifyArchivedEmploymentChange({ employeeName: 'Avery Bolling', flags: { salary: true }, oldInformation: '22', newInformation: '23', reason: 'Performance' }).category, 'compensation_benefits');
});

test('uses the approved 2026 form archive as the internal-mobility baseline', () => {
  const classified = employmentChangeArchive2026.map(classifyArchivedEmploymentChange);
  const counts = classified.reduce((result, record) => ({ ...result, [record.category]: (result[record.category] || 0) + 1 }), {});
  assert.equal(employmentChangeArchive2026.length, 115);
  assert.deepEqual(counts, { compensation_benefits: 88, promotion: 7, other: 13, lateral_movement: 7 });
  assert.equal(classified.some(record => /test080502/i.test(record.employeeName)), false);
});

test('matches an employee full name without partial last-name collisions', () => {
  const employees = [
    { 'First Name': 'Ryan', 'Last Name': 'Russell' },
    { 'First Name': 'Ryan', 'Last Name': 'Russell Jr.' },
  ];
  assert.deepEqual(findEmployeeMatches(employees, 'What is Ryan Russell Jr. current pay rate?'), [employees[1]]);
});

test('matches a unique employee by first name, last name, or a minor typo', () => {
  const employees = [
    { 'First Name': 'Cherie', 'Last Name': 'Lynch' },
    { 'First Name': 'Michael', 'Last Name': 'Davis' },
  ];
  assert.deepEqual(findEmployeeMatches(employees, 'Show me Cherie'), [employees[0]]);
  assert.deepEqual(findEmployeeMatches(employees, 'What is Lynch paid?'), [employees[0]]);
  assert.deepEqual(findEmployeeMatches(employees, 'Show me Cherrie Linch'), [employees[0]]);
});

test('returns candidate employees when a short name is ambiguous', () => {
  const employees = [
    { 'First Name': 'Michael', 'Last Name': 'Davis' },
    { 'First Name': 'Michael', 'Last Name': 'Morrison' },
    { 'First Name': 'Cherie', 'Last Name': 'Lynch' },
  ];
  assert.deepEqual(findEmployeeMatches(employees, 'Tell me about Michael'), [employees[0], employees[1]]);
});

test('matches an employee by a configured preferred-name alias', () => {
  const employees = [
    { 'First Name': 'Xuan', 'Last Name': 'Yu' },
    { 'First Name': 'Cherie', 'Last Name': 'Lynch' },
  ];
  assert.deepEqual(findEmployeeMatches(employees, 'What is Myra Yu paid?'), [employees[0]]);
  assert.deepEqual(findEmployeeMatches(employees, 'Show me Myra'), [employees[0]]);
});

test('finds known compensation snapshot data', () => {
  const result = compensationRecord('Cherie Lynch');
  assert.equal(result.payType, 'Salary');
  assert.equal(result.rate, 75000);
});

test('identifies unfinished employment-change tasks', () => {
  assert.equal(employmentChangeIncomplete({ tasks: { file: { required: true } } }), true);
  assert.equal(employmentChangeIncomplete({ tasks: { file: { required: true, finalReviewedAt: new Date() } } }), false);
});

test('requires review for a new Parts / Service job title', () => {
  assert.equal(defaultPartsServiceClassification('Trailer Mechanic / Technician'), 'included');
  assert.equal(defaultPartsServiceClassification('Equipment Sales'), 'excluded');
  assert.equal(defaultPartsServiceClassification('New Facility Coordinator'), 'review');
  assert.equal(isPartsServiceFacilityEmployee({ Location: 'Dearborn', 'Job Title': 'New Facility Coordinator' }), false);
});

test('uses the saved annual Parts / Service classification', () => {
  const classifications = partsServiceClassificationMap([
    { jobTitle: 'New Facility Coordinator', status: 'included' },
    { jobTitle: 'Trailer Mechanic / Technician', status: 'excluded' },
  ]);
  assert.equal(isPartsServiceFacilityEmployee({ Location: 'Dearborn', 'Job Title': 'New Facility Coordinator' }, classifications), true);
  assert.equal(isPartsServiceFacilityEmployee({ Location: 'Dearborn', 'Job Title': 'Trailer Mechanic / Technician' }, classifications), false);
  assert.equal(isPartsServiceFacilityEmployee({ Location: 'Corporate', 'Job Title': 'New Facility Coordinator' }, classifications), false);
});

test('recognizes a location in a natural-language employee question', () => {
  const employees = [
    { Location: 'Dearborn' },
    { Location: 'Grand Rapids' },
  ];
  assert.equal(findLocationMatch(employees, 'Show me all employees at Dearborn'), 'Dearborn');
  assert.equal(findLocationMatch(employees, 'How many people work in Grand Rapids?'), 'Grand Rapids');
});

test('formats the location employee list with useful executive details', () => {
  const detail = locationEmployeeDetails({
    'First Name': 'Alex',
    'Last Name': 'Example',
    'Job Title': 'Service Manager',
    'Home Department': 'Service',
    'Position Status': 'Active',
    'Pay Category': 'Salary',
  });
  assert.equal(detail, 'Alex Example — Service Manager | Service | Active | Salary');
});

test('uses strict read-only tool schemas', () => {
  for (const tool of EXECUTIVE_TOOLS) {
    assert.equal(tool.strict, true);
    assert.equal(tool.parameters.additionalProperties, false);
    assert.deepEqual(new Set(tool.parameters.required), new Set(Object.keys(tool.parameters.properties)));
  }
});

test('searches complete Employment Change processing records from October 2026 onward', async () => {
  const employees = [
    { _id: 'employee-1', 'First Name': 'Alex', 'Last Name': 'Example', 'Position Status': 'Active' },
  ];
  const records = [
    {
      employeeId: 'employee-1', employeeName: 'Alex Example', effectiveDate: '2026-11-15', reason: 'Promotion and payroll update',
      changes: [{ field: 'Job Title', from: 'Advisor', to: 'Manager' }],
      requestedTracking: { payroll: true, insurance: false, retirement: false },
      requestedPayRate: { type: 'Annual Salary', amount: 90000 },
      followUpIssues: true, followUpUntil: '2026-12-15', followUpNotes: 'Confirm department transition',
      tasks: {
        file: { required: true, checkedAt: '2026-11-16', checkedBy: 'admin@example.com', tracker: { comments: 'Documents received', fieldsSnapshot: [{ id: 'approval', label: 'Approval' }], responses: { approval: 'Yes' } } },
        payroll: { required: true, applicable: true, actionDate: '2026-11-20', checkedAt: '2026-11-21', checkedBy: 'payroll@example.com' },
        insurance: { required: false, applicable: false }, retirement: { required: false, applicable: false }, followUp: { required: true },
      },
    },
    { employeeId: 'employee-1', employeeName: 'Alex Example', effectiveDate: '2026-09-30', reason: 'Legacy record', changes: [] },
  ];
  const cursor = { sort() { return this; }, async toArray() { return records; } };
  const resolve = createToolResolver({
    db: { collection: () => ({ find: () => cursor }) }, employees, compensationRecord: () => null,
    employmentChangeIncomplete: record => !record.tasks?.file?.finalReviewedAt || (record.tasks?.payroll?.required === true && !record.tasks?.payroll?.finalReviewedAt),
  });
  const result = await resolve('search_employment_changes', {
    employeeName: 'Alex', dateFrom: null, dateTo: null, status: 'in_progress', changeType: 'payroll', limit: 50,
  });
  assert.equal(result.count, 1);
  assert.equal(result.platformHistoryStartDate, '2026-10-01');
  assert.equal(result.records[0].employeeName, 'Alex Example');
  assert.equal(result.records[0].reasonNotes, 'Promotion and payroll update');
  assert.deepEqual(result.records[0].requestedPayRate, { type: 'Annual Salary', amount: 90000 });
  assert.equal(result.records[0].tasks.payroll.actionDate, '2026-11-20');
  assert.equal(result.records[0].fileTracker.comments, 'Documents received');
  assert.deepEqual(result.records[0].fileTracker.items, [{ item: 'Approval', response: 'Yes' }]);
  assert.equal(result.records[0].followUp.notes, 'Confirm department transition');
});

test('extracts text from a Responses API result', () => {
  assert.equal(extractOutputText({ output: [{ content: [{ type: 'output_text', text: 'Verified answer' }] }] }), 'Verified answer');
});

test('keeps location filters exact instead of merging Dearborn Warehouse into Dearborn', async () => {
  const employees = [
    { 'First Name': 'A', 'Last Name': 'One', Location: 'Dearborn', 'Position Status': 'Active' },
    { 'First Name': 'B', 'Last Name': 'Two', Location: 'Dearborn Warehouse', 'Position Status': 'Active' },
  ];
  const resolve = createToolResolver({ db: {}, employees, compensationRecord: () => null, employmentChangeIncomplete: () => false });
  const result = await resolve('search_employees', { name: null, location: 'Dearborn', department: null, jobTitle: null, manager: null, status: null, payType: null, limit: 100 });
  assert.equal(result.count, 1);
  assert.equal(result.employees[0].name, 'A One');
});

test('returns a complete historical monthly new-hire count', async () => {
  const employees = [
    { _id: 1, 'First Name': 'October', 'Last Name': 'Hire', 'Hire Date': '2026-10-10', 'Position Status': 'Active' },
    { _id: 2, 'First Name': 'Later', 'Last Name': 'Terminated', 'Hire Date': '2026-10-15', 'Termination Date': '2026-11-01', 'Position Status': 'Terminated' },
    { _id: 3, 'First Name': 'Cancelled', 'Last Name': 'Before Start', 'Hire Date': '2026-10-20', 'Termination Date': '2026-10-19', 'Position Status': 'Terminated' },
    { _id: 4, 'First Name': 'Yang', 'Last Name': 'Yang', 'Hire Date': '2026-10-01', 'Position Status': 'Active' },
  ];
  const resolve = createToolResolver({ db: {}, employees, compensationRecord: () => null, employmentChangeIncomplete: () => false });
  const result = await resolve('get_monthly_workforce_activity', { month: '2026-10', category: 'new_hires' });
  assert.equal(result.newHires.count, 2);
  assert.deepEqual(result.newHires.employees.map(employee => employee.name), ['October Hire', 'Later Terminated']);
});

test('does not answer monthly workforce history before the October 2026 platform launch', async () => {
  const resolve = createToolResolver({
    db: { collection: () => { throw new Error('Pre-launch history must not be queried.'); } },
    employees: [{ 'First Name': 'Legacy', 'Last Name': 'Record', 'Hire Date': '2026-09-15' }],
    compensationRecord: () => null,
    employmentChangeIncomplete: () => false,
  });
  const result = await resolve('get_monthly_workforce_activity', { month: '2026-09', category: 'all' });
  assert.equal(result.officialDataAvailable, false);
  assert.equal(result.platformHistoryStartDate, '2026-10-01');
  assert.match(result.status, /unavailable/i);
  assert.equal(result.newHires, undefined);
});

test('does not create a monthly HR and Safety summary before October 2026', async () => {
  const resolve = createToolResolver({
    db: { collection: () => { throw new Error('Pre-launch summary data must not be queried.'); } },
    employees: [],
    compensationRecord: () => null,
    employmentChangeIncomplete: () => false,
  });
  const result = await resolve('get_monthly_hr_safety_summary', { month: '2026-09' });
  assert.equal(result.officialDataAvailable, false);
  assert.equal(result.platformHistoryStartDate, '2026-10-01');
  assert.match(result.status, /unavailable/i);
});

test('excludes a candidate terminated before a planned First Day from workforce activity', async () => {
  const cancelled = {
    _id: 5,
    'First Name': 'Robert',
    'Last Name': 'Brooks',
    'First Day': '2026-11-16',
    'Termination Date': '2026-11-10',
    'Position Status': 'Terminated',
  };
  assert.equal(employeeHireDate(cancelled), '2026-11-16');
  assert.equal(isPreEmploymentCancellation(cancelled), true);
  const resolve = createToolResolver({ db: {}, employees: [cancelled], compensationRecord: () => null, employmentChangeIncomplete: () => false });
  const newHireResult = await resolve('get_monthly_workforce_activity', { month: '2026-11', category: 'new_hires' });
  const terminationResult = await resolve('get_monthly_workforce_activity', { month: '2026-11', category: 'terminations' });
  assert.equal(newHireResult.newHires.count, 0);
  assert.equal(terminationResult.terminations.count, 0);
});

test('excludes the administrator-confirmed Robert Brooks pre-employment cancellation even when legacy dates are unreliable', () => {
  assert.equal(isPreEmploymentCancellation({
    'First Name': 'Robert',
    'Last Name': 'Brooks',
    'Hire Date': '2026-11-16',
    'Termination Date': '2026-11-17',
    'Position Status': 'Terminated',
  }), true);
});

test('treats pre-2027 Training and Injury data as testing in the read-only assistant', async () => {
  const resolve = createToolResolver({
    db: { collection: () => { throw new Error('Pre-launch Injury and Training records must not be queried.'); } },
    employees: [],
    compensationRecord: () => null,
    employmentChangeIncomplete: () => false,
    currentDate: '2026-12-03',
  });
  const injury = await resolve('get_open_case_summary', { category: 'injury' });
  const training = await resolve('get_open_case_summary', { category: 'training' });
  assert.equal(injury.injury.officialDataAvailable, false);
  assert.match(injury.injury.status, /testing only/i);
  assert.equal(training.training.officialDataAvailable, false);
  assert.match(training.training.status, /testing only/i);
});

test('excludes pre-2027 Injury test cases after the production launch', async () => {
  const records = [
    { injuryDateTime: '2026-12-15', closedAt: null, oshaRecordable: 'Yes' },
    { injuryDateTime: '2027-01-05', closedAt: null, oshaRecordable: 'No' },
  ];
  const resolve = createToolResolver({
    db: { collection: () => ({ find: () => ({ toArray: async () => records }) }) },
    employees: [],
    compensationRecord: () => null,
    employmentChangeIncomplete: () => false,
    currentDate: '2027-01-10',
  });
  const result = await resolve('get_open_case_summary', { category: 'injury' });
  assert.equal(result.injury.officialDataAvailable, true);
  assert.equal(result.injury.openCases, 1);
  assert.equal(result.injury.oshaRecordable, 0);
});
