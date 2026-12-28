const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { approvedScope, readerIncluded, createKnowledgeReaderAccessRouter, PROJECTION } = require('./knowledgeReaderAccess');
const scope = { readerAccess: 'Restricted', locations: ['dearborn', 'wixom'], departments: ['service'] };

test('approved scope requires explicit, valid access and locations; no string coercion', () => {
  for (const value of [null, {}, [], { ...scope, locations: [] }, { ...scope, departments: null },
    { ...scope, locations: [null] }, { ...scope, departments: [42] }, { ...scope, readerAccess: 'Unapproved' }])
    assert.equal(approvedScope(value), null);
});
test('restricted access matches location AND department, multiple locations are a union', () => {
  for (const location of ['Dearborn', ' WIXOM ']) assert.equal(readerIncluded({ Location: location, Department: 'Service' }, scope), true);
  assert.equal(readerIncluded({ Location: 'Corporate', Department: 'Service' }, scope), false);
  assert.equal(readerIncluded({ Location: 'Dearborn', Department: 'HR' }, scope), false);
});
test('all departments means within selected locations; missing and malformed membership denied', () => {
  assert.equal(readerIncluded({ Location: 'Dearborn', Department: 'HR' }, { ...scope, departments: [] }), true);
  for (const person of [{}, { Location: 'Corporate', Department: 'HR' }, { Location: {}, Department: 'Service' }, { Location: 'Dearborn', Department: 42 }])
    assert.equal(readerIncluded(person, { ...scope, departments: [] }), false);
});
test('whitespace home department falls back and formatting uses Company App normalization', () => {
  assert.equal(readerIncluded({ Location: 'Dearborn', 'Home Department': ' ', Department: 'Office / Admin' },
    { ...scope, departments: ['office/admin'] }), true);
});
test('company-wide requires a resolved person; privileged roles do not override restricted scope', () => {
  assert.equal(readerIncluded(null, { readerAccess: 'Company-wide' }), false);
  assert.equal(readerIncluded({}, { readerAccess: 'Company-wide' }), true);
  assert.equal(readerIncluded({ Location: 'Corporate', Department: 'HR', role: 'Release Owner', isCreator: true }, scope), false);
});

async function harness(t, options = {}) {
  let calls = 0; const secret = 'b'.repeat(64);
  const app = express();
  app.use('/reader', createKnowledgeReaderAccessRouter({ uri: 'unused', databaseName: 'mock',
    token: () => options.token || secret, directoryToken: () => 'a'.repeat(64),
    createClient: () => { calls++; if (options.factoryError) throw Error('private failure'); return {
      connect: async () => { if (options.connectError) throw Error('private failure'); },
      close: async () => { if (options.closeError) throw Error('private failure'); },
      db: () => ({ collection: name => { assert.equal(name, 'employees'); return { find: (filter, config) => {
        assert.equal(filter['Account Active'], 'Active'); assert.equal(filter.Email.$regex, '^reader@royaltrailersales\\.com$');
        assert.deepEqual(config.projection, PROJECTION);
        return { limit: limit => { assert.equal(limit, 2); return { toArray: async () => options.rows || [{ Location: 'Dearborn', Department: 'Service' }] }; } };
      } }; } }),
    }; } }));
  const server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  t.after(() => new Promise(r => server.close(r)));
  const send = async (auth = `Bearer ${secret}`, input = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/reader`, { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: auth },
      body: JSON.stringify({ actorEmail: 'reader@royaltrailersales.com', approvedReaders: scope, ...input }) });
    return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() };
  };
  return { send, calls: () => calls };
}
test('directory-only token is not accepted; no database reads before authentication', async t => {
  const h = await harness(t);
  for (const auth of ['', `Bearer ${'a'.repeat(64)}`]) assert.equal((await h.send(auth)).status, 401);
  assert.equal(h.calls(), 0);
});
test('HTTP returns a decision only and never profile, scope or employee data', async t => {
  const h = await harness(t); const response = await h.send();
  assert.deepEqual(response, { status: 200, cache: 'no-store', body: { allowed: true } });
});
test('absent and ambiguous employees denied', async t => {
  for (const rows of [[], [{}, {}]]) { const h = await harness(t, { rows }); assert.deepEqual((await h.send()).body, { allowed: false }); }
});
test('malformed scope and identity rejected before querying', async t => {
  const h = await harness(t);
  for (const input of [{ actorEmail: 'not-an-email' }, { actorEmail: {} }, { approvedReaders: {} }])
    assert.equal((await h.send(undefined, input)).status, 400);
  assert.equal(h.calls(), 0);
});
test('database factory, connection and cleanup failures are unavailable, never allowed', async t => {
  for (const option of ['factoryError', 'connectError', 'closeError']) {
    const h = await harness(t, { [option]: true }); const response = await h.send();
    assert.equal(response.status, 503); assert.equal(response.body.allowed, undefined);
    assert.equal(JSON.stringify(response).includes('private failure'), false);
  }
});
test('reusing the directory credential is explicitly refused', async t => {
  const h = await harness(t, { token: 'a'.repeat(64) }); assert.equal((await h.send(`Bearer ${'a'.repeat(64)}`)).status, 401);
  assert.equal(h.calls(), 0);
});
