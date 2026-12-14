const crypto = require('node:crypto');

const clean = value => value == null ? '' : String(value).trim();

function requestedSnapshotVersion(value) {
  if (value == null || value === '') return null;
  const version = Number(value);
  return Number.isInteger(version) && version > 0 ? version : null;
}

function snapshotQuery(year, requestedVersion) {
  const version = requestedSnapshotVersion(requestedVersion);
  return version == null ? { year, status: 'Published' } : { year, version, status: { $in: ['Published', 'Superseded'] } };
}

async function loadAnnualSnapshot(db, year, requestedVersion) {
  const version = requestedSnapshotVersion(requestedVersion);
  const cursor = db.collection('executive_annual_assessment_snapshots').find(snapshotQuery(year, version));
  return cursor.sort({ version: -1 }).limit(1).next();
}

function snapshotMeta(snapshot) {
  if (!snapshot) return null;
  return {
    year: snapshot.year,
    version: snapshot.version,
    status: snapshot.status,
    businessCutoff: snapshot.businessCutoff,
    publishedAt: snapshot.publishedAt,
    publishedBy: snapshot.publishedBy,
    contentHash: snapshot.contentHash,
  };
}

function snapshotSection(snapshot, key) {
  if (!snapshot?.data || !Object.prototype.hasOwnProperty.call(snapshot.data, key)) return null;
  return { ...structuredClone(snapshot.data[key]), snapshot: snapshotMeta(snapshot) };
}

function createAnnualSnapshotDocument({ year, version, publishedBy, data, sourceCommit = '', revisionNote = '', now = new Date() }) {
  const publishedAt = now instanceof Date ? now : new Date(now);
  const contentHash = crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
  return {
    year,
    version,
    status: 'Published',
    businessCutoff: `${year}-12-31`,
    publishedAt,
    publishedBy: clean(publishedBy).toLowerCase(),
    revisionNote: clean(revisionNote),
    sourceCommit: clean(sourceCommit),
    ruleVersion: `${year}.1`,
    contentHash,
    data: structuredClone(data),
  };
}

module.exports = {
  createAnnualSnapshotDocument,
  loadAnnualSnapshot,
  requestedSnapshotVersion,
  snapshotMeta,
  snapshotQuery,
  snapshotSection,
};
