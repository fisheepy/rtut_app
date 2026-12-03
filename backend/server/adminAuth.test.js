const test = require('node:test');
const assert = require('node:assert/strict');
const { getSessionFromRequest, setSessionCookie } = require('./adminAuth');

test('supports a three-day persistent Executive Intelligence session', () => {
  let cookie = '';
  const res = { setHeader: (_name, value) => { cookie = value; } };
  const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
  const startedAt = Date.now();

  setSessionCookie(res, {
    email: 'myu@royaltrailersales.com',
    type: 'executive-intelligence',
  }, threeDaysMs);

  assert.match(cookie, /Max-Age=259200/);
  const session = getSessionFromRequest({ headers: { cookie } });
  assert.equal(session.email, 'myu@royaltrailersales.com');
  assert.equal(session.type, 'executive-intelligence');
  assert.ok(session.exp >= startedAt + threeDaysMs);
  assert.ok(session.exp <= Date.now() + threeDaysMs);
});
