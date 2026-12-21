const { timingSafeEqual } = require('node:crypto');
const { canonicalizeEmployeeRosterFields, cleanEmployeeFieldLabel, normalizeEmployeeFieldValue } = require('./training/employeeFieldFormat');

const DIRECTORY_PROJECTION = Object.freeze({ _id: 0, Location: 1, 'Home Department': 1, Department: 1 });
// Match the current employee roster's definition of Active. Historical employee
// labels must not be proposed as current reader options.
const DIRECTORY_FILTER = Object.freeze({ 'Account Active': 'Active' });

function directoryTokenAccepted(header, configuredToken) {
  // A dedicated credential cannot be used on employee, payroll or admin routes.
  if (!/^[a-f0-9]{64}$/i.test(String(configuredToken || ''))) return false;
  const match = /^Bearer ([a-f0-9]{64})$/i.exec(String(header || ''));
  return Boolean(match) && timingSafeEqual(Buffer.from(match[1]), Buffer.from(configuredToken));
}

function directoryFromEmployees(rows) {
  const normalized = canonicalizeEmployeeRosterFields(rows.map((r) => ({
    location: r.Location,
    department: r['Home Department'] || r.Department,
  })), ['location', 'department']);
  function options(field) {
    const found = new Map();
    for (const row of normalized) {
      const label = cleanEmployeeFieldLabel(row[field]);
      if (!label) continue;
      const key = normalizeEmployeeFieldValue(label);
      found.set(key, { key, label });
    }
    return [...found.values()].sort((a, b) => a.label.localeCompare(b.label, 'en'));
  }
  // Keep the relationship, not just two unrelated option lists. The upload form
  // can union departments for selected locations without guessing from labels.
  const pairs = new Map();
  for (const row of normalized) {
    const locationKey = normalizeEmployeeFieldValue(row.location);
    const departmentKey = normalizeEmployeeFieldValue(row.department);
    if (!locationKey || !departmentKey) continue;
    pairs.set(JSON.stringify([locationKey, departmentKey]), { locationKey, departmentKey });
  }
  const locationDepartments = [...pairs.values()].sort((a, b) =>
    a.locationKey.localeCompare(b.locationKey, 'en') || a.departmentKey.localeCompare(b.departmentKey, 'en'));
  return { source: 'Company App', locations: options('location'), departments: options('department'), locationDepartments };
}

function createKnowledgeDirectoryRouter({ uri, databaseName, token = () => process.env.KNOWLEDGE_DIRECTORY_TOKEN, createClient, now = () => new Date() }) {
  const express = require('express');
  const router = express.Router();
  const clientFactory = createClient || (() => {
    const { MongoClient } = require('mongodb');
    return new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
  });
  router.get('/', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!directoryTokenAccepted(req.get('authorization'), token())) {
      return res.status(401).json({ error: 'Directory access is not authorized.' });
    }
    const client = clientFactory();
    try {
      await client.connect();
      // No general employee endpoint or due-change reconciler: this is read-only.
      const rows = await client.db(databaseName).collection('employees')
        .find(DIRECTORY_FILTER, { projection: DIRECTORY_PROJECTION }).limit(20001).toArray();
      if (rows.length > 20000) throw new Error('Directory source exceeds supported size');
      const directory = directoryFromEmployees(rows);
      if (!directory.locations.length || !directory.departments.length) {
        return res.status(503).json({ error: 'The directory is incomplete. Keep the last verified directory.' });
      }
      return res.json({ ...directory, schemaVersion: 1, employeeScope: 'Active', fetchedAt: now().toISOString(),
        retirementPolicy: 'Missing values do not automatically retire existing Knowledge Sharing entries.' });
    } catch {
      // Never log the credential, database URI or employee records.
      return res.status(503).json({ error: 'Directory is unavailable. Keep the last verified directory.' });
    } finally {
      await client.close();
    }
  });
  return router;
}

module.exports = { createKnowledgeDirectoryRouter, directoryTokenAccepted, directoryFromEmployees, DIRECTORY_PROJECTION, DIRECTORY_FILTER };
