// Server-to-server decision only. Never expose an employee directory to RKS.
const { directoryTokenAccepted } = require('./knowledgeDirectory');
const { normalizeEmployeeFieldValue } = require('./training/employeeFieldFormat');
const PROJECTION = Object.freeze({ _id: 0, Location: 1, 'Home Department': 1, Department: 1 });
const text = value => typeof value === 'string' ? value.trim() : '';

function approvedScope(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.readerAccess === 'Company-wide') return { readerAccess: 'Company-wide' };
  if (value.readerAccess !== 'Restricted' || !Array.isArray(value.locations) || !value.locations.length ||
      !Array.isArray(value.departments) || value.locations.length > 100 || value.departments.length > 200 ||
      ![...value.locations, ...value.departments].every(x => typeof x === 'string' && x.trim() && x.length <= 200)) return null;
  return { readerAccess: 'Restricted', locations: value.locations.map(normalizeEmployeeFieldValue),
    departments: value.departments.map(normalizeEmployeeFieldValue) };
}

function readerIncluded(employee, scope) {
  const audience = approvedScope(scope);
  if (!employee || !audience) return false;
  if (audience.readerAccess === 'Company-wide') return true;
  const location = normalizeEmployeeFieldValue(text(employee.Location));
  const department = normalizeEmployeeFieldValue(text(employee['Home Department']) || text(employee.Department));
  // No role, creator, uploader, administrator or approval privilege bypass.
  return Boolean(location && department && audience.locations.includes(location) &&
    (!audience.departments.length || audience.departments.includes(department)));
}

function createKnowledgeReaderAccessRouter({ uri, databaseName, createClient,
  token = () => process.env.KNOWLEDGE_READER_ACCESS_TOKEN,
  directoryToken = () => process.env.KNOWLEDGE_DIRECTORY_TOKEN }) {
  const express = require('express');
  const router = express.Router();
  const factory = createClient || (() => new (require('mongodb').MongoClient)(uri, { serverSelectionTimeoutMS: 10000 }));
  router.post('/', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const secret = token();
    // The previously approved directory-only credential must remain directory-only.
    if (!secret || secret === directoryToken() || !directoryTokenAccepted(req.get('authorization'), secret))
      return res.status(401).json({ error: 'Reader authorization is unavailable.' });
    next();
  }, express.json({ limit: '32kb' }), async (req, res) => {
    const email = text(req.body?.actorEmail).toLowerCase();
    const scope = approvedScope(req.body?.approvedReaders);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !scope)
      return res.status(400).json({ error: 'A verified actor and approved reader scope are required.' });
    let client; let status = 200; let result = { allowed: false };
    try {
      client = factory();
      await client.connect();
      const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rows = await client.db(databaseName).collection('employees').find({
        'Account Active': 'Active', Email: { $regex: `^${escaped}$`, $options: 'i' },
      }, { projection: PROJECTION }).limit(2).toArray();
      // Missing/ambiguous/inactive identities never broaden access.
      result = { allowed: rows.length === 1 && readerIncluded(rows[0], scope) };
    } catch { status = 503; result = { error: 'Reader authorization is unavailable.' }; }
    finally {
      if (client) try { await client.close(); } catch { status = 503; result = { error: 'Reader authorization is unavailable.' }; }
    }
    return res.status(status).json(result);
  });
  return router;
}

module.exports = { approvedScope, readerIncluded, createKnowledgeReaderAccessRouter, PROJECTION };
