const test = require('node:test');
const assert = require('node:assert/strict');
const { createAnnualSnapshotDocument, requestedSnapshotVersion, snapshotQuery, snapshotSection } = require('./annualSnapshots');

test('selects the latest published annual snapshot unless a version is requested', () => {
  assert.deepEqual(snapshotQuery(2026), { year: 2026, status: 'Published' });
  assert.deepEqual(snapshotQuery(2026, '1'), { year: 2026, version: 1, status: { $in: ['Published', 'Superseded'] } });
  assert.equal(requestedSnapshotVersion('not-a-version'), null);
});

test('published 2026 snapshot remains unchanged when 2027 live data changes', () => {
  const live = { denominator: 244, turnover: 39, employees: ['2026 employee'] };
  const snapshot = createAnnualSnapshotDocument({
    year: 2026, version: 1, publishedBy: 'myu@royaltrailersales.com',
    data: { workforceStability: live }, now: new Date('2027-01-02T15:00:00Z'),
  });
  live.denominator = 245;
  live.employees.push('2027 new hire');
  const historical = snapshotSection(snapshot, 'workforceStability');
  assert.equal(historical.denominator, 244);
  assert.deepEqual(historical.employees, ['2026 employee']);
  assert.equal(historical.snapshot.version, 1);
});

test('a revised version preserves the original version and gets a different hash', () => {
  const v1 = createAnnualSnapshotDocument({ year: 2026, version: 1, publishedBy: 'myu@royaltrailersales.com', data: { score: 80 } });
  const v2 = createAnnualSnapshotDocument({ year: 2026, version: 2, publishedBy: 'myu@royaltrailersales.com', data: { score: 82 }, revisionNote: 'Approved historical correction' });
  assert.equal(v1.data.score, 80);
  assert.equal(v2.data.score, 82);
  assert.notEqual(v1.contentHash, v2.contentHash);
});
