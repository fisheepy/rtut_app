const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createKnowledgeDirectoryRouter, directoryTokenAccepted, directoryFromEmployees, DIRECTORY_PROJECTION, DIRECTORY_FILTER } = require('./knowledgeDirectory');

test('directory credential fails closed and only accepts the dedicated bearer header', () => {
  const token = 'a'.repeat(64);
  for (const candidate of ['', null, 'Bearer short', token, `Basic ${token}`, `Bearer ${'b'.repeat(64)}`]) {
    assert.equal(directoryTokenAccepted(candidate, token), false);
  }
  assert.equal(directoryTokenAccepted(`Bearer ${token}`, ''), false);
  assert.equal(directoryTokenAccepted(`Bearer ${token}`, token), true);
});

test('catalogue deduplicates formatting without leaking people and keeps source identity', () => {
  const result = directoryFromEmployees([
    { Location: ' Dearborn ', 'Home Department': 'Office / Admin', Email: 'private@example.com', 'Pay Rate': 99 },
    { Location: 'DEARBORN', 'Home Department': 'OFFICE/ADMIN' },
    { Location: 'Wixom', Department: 'Service' },
    { Location: '', Department: '' },
  ]);
  assert.deepEqual(result.locations, [{ key: 'dearborn', label: 'Dearborn' }, { key: 'wixom', label: 'Wixom' }]);
  assert.deepEqual(result.departments, [{ key: 'office/admin', label: 'Office/Admin' }, { key: 'service', label: 'Service' }]);
  assert.deepEqual(result.locationDepartments, [
    { locationKey: 'dearborn', departmentKey: 'office/admin' },
    { locationKey: 'wixom', departmentKey: 'service' },
  ]);
  assert.equal(JSON.stringify(result).includes('private'), false);
  assert.deepEqual(Object.keys(DIRECTORY_PROJECTION).sort(), ['Department', 'Home Department', 'Location', '_id'].sort());
});

test('location department membership comes from employee pairs, not department names', () => {
  const result = directoryFromEmployees([
    { Location: 'Dearborn', Department: 'Shared Services' },
    { Location: 'Wixom', Department: 'Shared Services' },
    { Location: 'Wixom', Department: 'Dearborn Office' },
    { Location: 'WIXOM', Department: 'Shared Services' },
    { Location: 'Corporate', Department: '' },
  ]);
  assert.deepEqual(result.locationDepartments, [
    { locationKey: 'dearborn', departmentKey: 'shared services' },
    { locationKey: 'wixom', departmentKey: 'dearborn office' },
    { locationKey: 'wixom', departmentKey: 'shared services' },
  ]);
});

test('HTTP route requires authorization before any database call and returns only catalogue fields', async (t) => {
  let clients = 0; let closes = 0;
  const token = 'a'.repeat(64);
  const app = express();
  app.use('/directory', createKnowledgeDirectoryRouter({ uri: 'unused', databaseName: 'test', token: () => token,
    now: () => new Date('2026-12-21T00:00:00Z'),
    createClient: () => {
      clients += 1;
      return { connect: async () => {}, close: async () => { closes += 1; }, db: () => ({ collection: (name) => {
        assert.equal(name, 'employees');
        return { find: (filter, options) => {
          assert.deepEqual(filter, { 'Account Active': 'Active' }); assert.deepEqual(options.projection, DIRECTORY_PROJECTION);
          const source = [
            { 'Account Active': 'Active', Location: 'Dearborn', Department: 'Service' },
            { 'Account Active': 'Inactive', Location: 'Historical Typo', Department: 'Historical Department' },
            { Location: 'Missing Status', Department: 'Unknown' },
          ];
          return { limit: (n) => { assert.equal(n, 20001); return { toArray: async () => source.filter(row => row['Account Active'] === filter['Account Active']) }; } };
        } };
      } }) };
    } }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/directory`;
  assert.equal((await fetch(`${url}?token=${token}`)).status, 401);
  assert.equal(clients, 0);
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  assert.equal(body.source, 'Company App'); assert.equal(body.departments[0].label, 'Service');
  assert.equal(body.employeeScope, 'Active');
  assert.deepEqual(body.locations, [{ key: 'dearborn', label: 'Dearborn' }]);
  assert.deepEqual(body.departments, [{ key: 'service', label: 'Service' }]);
  assert.deepEqual(DIRECTORY_FILTER, { 'Account Active': 'Active' });
  assert.equal(closes, 1);
  assert.equal((await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}` } })).status, 404);
  assert.equal(clients, 1);
});
