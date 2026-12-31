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
    { injuryDateTime: '2026-12-15', createdAt: '2026-12-15', closedAt: null, oshaRecordable: 'Yes' },
    { injuryDateTime: '2027-01-05', createdAt: '2027-01-05', closedAt: null, oshaRecordable: 'No' },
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

// Mixed historical/test and production records; no real employee or MongoDB data.
const rolloverInjuries = [
  { _id: 'test-open', injuryDateTime: '2026-12-31T23:59', createdAt: '2027-01-01T05:01:00Z', closedAt: null, oshaRecordable: 'Yes' },
  { _id: 'test-closed-in-january', injuryDateTime: '2026-12-30T09:00', closedAt: '2027-01-02T15:00:00Z', oshaRecordable: 'Yes' },
  { _id: 'test-legacy-date', injuryDate: '2026-12-31', closedAt: null, oshaRecordable: 'Yes' },
  { _id: 'test-utc-created', createdAt: new Date('2027-01-01T04:59:59.999Z'), closedAt: null, oshaRecordable: 'Yes' },
  { _id: 'prelaunch-created-future-injury', injuryDateTime: '2027-01-01T09:00', createdAt: '2026-12-29T09:00', closedAt: null, oshaRecordable: 'Yes' },
  { _id: 'undated', closedAt: null, oshaRecordable: 'Yes' },
  { _id: 'invalid-date', injuryDateTime: '2027-02-31T09:00', createdAt: '2027-01-02', closedAt: null, oshaRecordable: 'Yes' },
  { _id: 'launch-open', injuryDateTime: '2027-01-01T00:00', createdAt: '2027-01-01T00:30', closedAt: null, oshaRecordable: 'Recordable' },
  { _id: 'january-closed', injuryDateTime: '2027-01-01T09:00', createdAt: '2027-01-01T10:00', closedAt: '2027-01-02T15:00:00Z', oshaRecordable: 'Yes' },
  { _id: 'missing-created-date', injuryDate: '2027-01-01', closedAt: '', oshaRecordable: 'No' },
  { _id: 'created-at-production', createdAt: new Date('2027-01-01T05:00:00Z'), oshaRecordable: 'No' },
  { _id: 'future-injury', injuryDateTime: '2027-02-01T09:00', createdAt: '2027-01-02T09:00', closedAt: null, oshaRecordable: 'Yes' },
  { _id: 'invalid-closure', injuryDateTime: '2027-01-03T09:00', createdAt: '2027-01-03T10:00', closedAt: 'invalid', oshaRecordable: 'Yes' },
];

function mockInjuryDb(records, queries = [], audits = []) {
  return {
    collection(name) {
      return {
        find(query) {
          queries.push({ name, query });
          const rows = name === 'work_injury_cases'
            ? (query.closedAt ? records.filter(record => !record.closedAt) : records)
            : [];
          return {
            sort() { return this; },
            limit() { return this; },
            async next() { return null; },
            async toArray() { return structuredClone(rows); },
          };
        },
        async findOne() { return null; },
        // The ask endpoint writes an audit event even for read-only answers.
        // Only that in-memory audit insert is allowed; all other writes fail.
        ...(name === 'executive_assistant_audit' ? { async insertOne(record) { audits.push(record); } } : {}),
      };
    },
  };
}

test('efficiency archive selects exact version without live reads or unauthorized access', async t => {
  const { MongoClient } = require('mongodb');
  t.mock.method(MongoClient.prototype, 'connect', async function () { return this; });
  t.mock.method(MongoClient.prototype, 'close', async () => {});
  t.mock.method(MongoClient.prototype, 'db', () => ({
    collection(name) {
      assert.equal(name, 'executive_annual_assessment_snapshots');
      return { find(query) { return { sort() { return this; }, limit() { return this; }, async next() {
        if (query.version === 3) return null;
        return { version: query.version, data: query.version === 1 ? {} : { operationalEfficiency: { employeeBase: 205, companyApp: {}, recruitment: {} } } };
      } }; } };
    }
  }));
  const router = require('./routes').createExecutiveRouter({ uri: 'mongodb://127.0.0.1:1/', databaseName: 'mock', requireExecutiveSession: () => {} });
  const handler = router.stack.find(l => l.route?.path.endsWith('/operational-efficiency')).route.stack[0].handle;
  async function read(version, email = 'myu@royaltrailersales.com') {
    const res = { code: 200, status(code) { this.code = code; return this; }, json(data) { this.data = data; } };
    await handler({ query: { version }, adminSession: { email } }, res, () => assert.fail('Unexpected live read'));
    return res;
  }
  assert.equal((await read('2')).data.employeeBase, 205);
  for (const layer of router.stack.filter(l => !l.route?.stack[0].handle.toString().includes('SAFETY_PERFORMANCE_2026') && /safety-performance|workforce-stability|bench-strength|pay-structure/.test(l.route?.path))) {
    const res = { status(code) { this.code = code; return this; }, json() {} };
    await layer.route.stack[0].handle({ query: { version: '1' }, adminSession: { email: 'myu@royaltrailersales.com' } }, res, () => assert.fail('Unexpected live fallback'));
    assert.equal(res.code, 404);
  }
  assert.match((await read('1')).data.error, /not archived/);
  assert.equal((await read('3')).code, 404);
  assert.equal((await read(['1', '2'])).code, 400);
  assert.equal((await read('2', 'other@example.org')).code, 403);
});

test('publication stores each draft under its own key and rejects misplaced data', async t => {
  const { MongoClient } = require('mongodb');
  const saved = [];
  t.mock.method(MongoClient.prototype, 'connect', async function () { return this; });
  t.mock.method(MongoClient.prototype, 'close', async () => {});
  t.mock.method(MongoClient.prototype, 'db', () => ({ collection: () => ({
    createIndex: async () => {}, find: () => ({ sort() { return this; }, limit() { return this; }, next: async () => null }),
    insertOne: async doc => saved.push(doc),
  }) }));
  const drafts = {
    2026: { sections: [] }, 'workforce-stability': { preliminaryScore: 81 },
    'bench-strength': { talentReadinessScore: 84 }, 'safety-performance': require('./safetyPerformance2026.json'),
    'operational-efficiency': { companyApp: {}, recruitment: {} }, 'pay-structure': { salaryEmployees: [], hourlyEmployees: [] },
    overview: { turnover: { ytd: { summary: {} }, partsService: { ytd: {} } } },
  };
  t.mock.method(globalThis, 'fetch', async url => ({ ok: true, json: async () => drafts[new URL(url).pathname.split('/').pop()] }));
  const router = require('./routes').createExecutiveRouter({ uri: 'mongodb://127.0.0.1:1/', databaseName: 'mock', requireExecutiveSession: () => {} });
  const publish = router.stack.find(l => l.route?.path.endsWith('/snapshots/publish')).route.stack[0].handle;
  const run = () => publish({ protocol: 'http', get: () => 'localhost', headers: {}, adminSession: { email: 'myu@royaltrailersales.com' } }, { status() { return this; }, json() {} });
  await run();
  assert.deepEqual(saved[0].data.assessment, drafts[2026]);
  assert.deepEqual(saved[0].data.operationalEfficiency, drafts['operational-efficiency']);
  assert.deepEqual(saved[0].data.overviewTurnover, drafts.overview.turnover);
  assert.deepEqual(saved[0].data.payStructure, drafts['pay-structure']);
  drafts[2026] = drafts['operational-efficiency'];
  await run();
  assert.equal(saved.length, 1);
});

function mockExecutiveRouter(t, db) {
  const { MongoClient } = require('mongodb');
  const { createExecutiveRouter } = require('./routes');
  t.mock.method(MongoClient.prototype, 'connect', async function () { return this; });
  t.mock.method(MongoClient.prototype, 'db', () => db);
  t.mock.method(MongoClient.prototype, 'close', async () => {});
  // The overview has a pre-existing salary reconciliation hook. Let it see
  // only the empty mock employee collection; no write methods exist here.
  const saved = { STARTUP_RECONCILIATION_ENABLED: process.env.STARTUP_RECONCILIATION_ENABLED, OPENAI_API_KEY: process.env.OPENAI_API_KEY };
  process.env.STARTUP_RECONCILIATION_ENABLED = 'true';
  delete process.env.OPENAI_API_KEY;
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const router = createExecutiveRouter({
    uri: 'mongodb://127.0.0.1:1/',
    databaseName: 'rtut_staging_injury_test',
    requireExecutiveSession: (_req, _res, next) => next(),
  });
  return async (path, method, body) => {
    const route = router.stack.find(layer => layer.route?.path === path && layer.route.methods[method]).route;
    let status = 200;
    let data;
    const res = {
      status(code) { status = code; return this; },
      json(value) { data = value; return this; },
    };
    await route.stack[0].handle({ query: {}, body }, res);
    assert.equal(status, 200, JSON.stringify(data));
    return data;
  };
}

test('overview and guided fallback exclude all pre-launch injuries at Eastern midnight and retain production cases across years', async t => {
  const queries = [];
  const audits = [];
  const records = structuredClone(rolloverInjuries);
  const request = mockExecutiveRouter(t, mockInjuryDb(records, queries, audits));
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-01T04:59:59.999Z') });
  const before = await request('/overview', 'get');
  assert.equal(before.injuryDataLive, false);
  assert.deepEqual(before.currentInjuryCases, []);
  assert.deepEqual(before.annualOshaRecordableCases, []);
  assert.equal(before.openInjuryCases, 0);
  const beforeFallback = await request('/ask', 'post', { question: 'How many open injury cases?' });
  assert.match(beforeFallback.answer, /testing data/);
  const prelaunchInjuryQueries = queries.filter(query => query.name === 'work_injury_cases');

  t.mock.timers.setTime(Date.parse('2027-01-01T05:00:00.000Z'));
  const after = await request('/overview', 'get');
  assert.equal(after.currentMonth, '2027-01');
  assert.equal(after.injuryDataLive, true);
  assert.equal(after.injuryLaunchDate, '2027-01-01');
  assert.equal(after.openInjuryCases, 2);
  assert.deepEqual(after.currentInjuryCases.map(row => row.id).sort(), ['created-at-production', 'january-closed', 'launch-open']);
  assert.ok(after.currentInjuryCases.every(row => row.injuryDate === '2027-01-01'));
  assert.deepEqual(after.annualOshaRecordableCases.map(row => row.id).sort(), ['january-closed', 'launch-open']);
  assert.deepEqual(after.injuryDataReviewCases.map(row => row.id).sort(), ['future-injury', 'invalid-closure', 'invalid-date', 'missing-created-date']);
  const afterFallback = await request('/ask', 'post', { question: 'How many open injury cases?' });
  assert.match(afterFallback.answer, /2 official open injury cases, including 1 marked OSHA recordable/);
  assert.equal(prelaunchInjuryQueries.length, 0);
  assert.equal(audits.length, 2);
  assert.ok(audits.every(audit => audit.readOnly));

  // A legitimate case that started in January but closes in February remains
  // in the February view; a January case already closed then no longer does.
  records.push({ _id: 'february-closed', injuryDateTime: '2027-01-25T12:00', createdAt: '2027-01-25T13:00', closedAt: new Date('2027-02-01T05:00:00Z'), oshaRecordable: 'Yes' });
  t.mock.timers.setTime(Date.parse('2027-02-01T05:00:00.000Z'));
  const february = await request('/overview', 'get');
  assert.equal(february.openInjuryCases, 3);
  assert.deepEqual(february.currentInjuryCases.map(row => row.id).sort(), ['created-at-production', 'february-closed', 'future-injury', 'launch-open']);
  assert.deepEqual(february.annualOshaRecordableCases.map(row => row.id).sort(), ['february-closed', 'future-injury', 'invalid-closure', 'january-closed', 'launch-open']);

  records.push({ _id: 'next-year-open', injuryDateTime: '2028-01-01T00:00', createdAt: '2028-01-01T00:30', closedAt: null, oshaRecordable: 'Yes' });
  t.mock.timers.setTime(Date.parse('2028-01-01T05:00:00.000Z'));
  const nextYear = await request('/overview', 'get');
  assert.equal(nextYear.openInjuryCases, 4);
  assert.deepEqual(nextYear.currentInjuryCases.map(row => row.id).sort(), ['created-at-production', 'future-injury', 'launch-open', 'next-year-open']);
  assert.deepEqual(nextYear.annualOshaRecordableCases.map(row => row.id), ['next-year-open']);
});

test('Smart AI open and monthly injury reports share the same launch boundary and exclude test cases closed in January', async () => {
  const queries = [];
  const resolveFor = currentDate => createToolResolver({
    db: mockInjuryDb(rolloverInjuries, queries),
    employees: [],
    compensationRecord: () => null,
    employmentChangeIncomplete: () => false,
    currentDate,
  });
  const prelaunch = await resolveFor('2026-12-31')('get_monthly_hr_safety_summary', { month: '2027-01' });
  assert.equal(prelaunch.officialDataAvailable, false);
  assert.match(prelaunch.status, /future/i);
  const resolve = resolveFor('2027-01-31');
  const december = await resolve('get_monthly_hr_safety_summary', { month: '2026-12' });
  assert.equal(december.injuryCases.officialDataAvailable, false);
  assert.deepEqual(december.injuryCases.records, []);
  assert.ok(queries.every(query => query.name !== 'work_injury_cases'));
  const open = await resolve('get_open_case_summary', { category: 'injury' });
  assert.equal(open.injury.openCases, 2);
  assert.equal(open.injury.oshaRecordable, 1);
  const january = await resolve('get_monthly_hr_safety_summary', { month: '2027-01' });
  assert.equal(january.injuryCases.officialDataAvailable, true);
  assert.equal(january.injuryCases.count, 3);
  assert.equal(january.injuryCases.records.every(record => record.injuryDate === '2027-01-01'), true);
  const futureMonth = await resolve('get_monthly_hr_safety_summary', { month: '2027-02' });
  assert.equal(futureMonth.officialDataAvailable, false);
  assert.match(futureMonth.status, /future/i);
  const annual = await resolve('get_annual_injury_summary', { year: 2027 });
  assert.equal(annual.officialDataAvailable, true);
  assert.equal(annual.oshaRecordableCases, 3);
  assert.equal(annual.openCases, 1);
  assert.equal(annual.closedCases, 1);
  assert.equal(annual.dataReviewCases, 1);
});

test('guided fallback distinguishes annual OSHA totals from open Injury cases', async t => {
  const request = mockExecutiveRouter(t, mockInjuryDb(rolloverInjuries));
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-31T17:00:00.000Z') });
  const annual = await request('/ask', 'post', { question: 'How many OSHA recordable cases were there in 2027?' });
  assert.match(annual.answer, /3 official OSHA-recordable cases for 2027/);
  const open = await request('/ask', 'post', { question: 'How many open injury cases are there?' });
  assert.match(open.answer, /2 official open injury cases/);
});
