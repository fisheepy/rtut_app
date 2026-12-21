// The live platform started on a fixed date, not the beginning of each
// reporting year. Keep this policy shared by the dashboard and both AI paths.
const INJURY_PRODUCTION_START = '2027-01-01';
const easternDateFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});

function easternDateKey(now = new Date()) {
  const parts = easternDateFormat.formatToParts(now);
  return `${parts.find(part => part.type === 'year').value}-${parts.find(part => part.type === 'month').value}-${parts.find(part => part.type === 'day').value}`;
}

// The injury form stores a local datetime (without a timezone). Preserve its
// calendar date. BSON Dates and offset-bearing ISO strings represent instants;
// convert them to the same Eastern business date used for the launch gate.
function injuryReportingDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : easternDateKey(value);
  if (typeof value !== 'string') return '';
  const text = value.trim();
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(text);
  if (!match) return '';
  const [, date, offset] = match;
  const day = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) return '';
  if (!offset) return date;
  const instant = new Date(text.replace(' ', 'T'));
  return Number.isNaN(instant.getTime()) ? '' : easternDateKey(instant);
}

// Preserve Smart AI's legacy field precedence. If a populated injury date is
// invalid, fail closed rather than replacing it with a later creation date.
const injuryDateKey = record => injuryReportingDate(record.injuryDateTime || record.injuryDate || record.createdAt);
const injuryCreatedDateKey = record => {
  const createdAt = injuryReportingDate(record?.createdAt);
  if (createdAt) return createdAt;
  try {
    return injuryReportingDate(record?._id?.getTimestamp?.());
  } catch {
    return '';
  }
};
const isInjuryDataLive = (dateKey = easternDateKey()) => dateKey >= INJURY_PRODUCTION_START;
const isProductionInjury = (record, asOfDate = easternDateKey()) => {
  const injuryDate = injuryDateKey(record);
  const createdDate = injuryCreatedDateKey(record);
  return Boolean(
    injuryDate
    && createdDate
    && injuryDate >= INJURY_PRODUCTION_START
    && createdDate >= INJURY_PRODUCTION_START
    && injuryDate <= asOfDate
    && createdDate <= asOfDate
  );
};
const isOpenInjury = record => record.closedAt == null || record.closedAt === '';
const hasInvalidClosureDate = record => !isOpenInjury(record) && !injuryReportingDate(record.closedAt);
const isOshaRecordable = record => ['yes', 'true', 'recordable', 'osha recordable'].includes(
  String(record.oshaRecordable ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
);

const officialInjuries = (records, asOfDate = easternDateKey()) => records.filter(record => isProductionInjury(record, asOfDate));
const openInjuries = (records, asOfDate = easternDateKey()) => officialInjuries(records, asOfDate)
  .filter(record => isOpenInjury(record));
const monthlyInjuries = (records, month, asOfDate = easternDateKey()) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > asOfDate.slice(0, 7)) return [];
  const monthStart = `${month}-01`;
  const [year, monthNumber] = month.split('-').map(Number);
  const calendarMonthEnd = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
  const monthEnd = calendarMonthEnd < asOfDate ? calendarMonthEnd : asOfDate;
  return officialInjuries(records, asOfDate).filter(record => {
    if (hasInvalidClosureDate(record)) return false;
    const injuryDate = injuryDateKey(record);
    const closedDate = injuryReportingDate(record.closedAt);
    return injuryDate <= monthEnd && (!closedDate || closedDate >= monthStart);
  });
};
const annualOshaInjuries = (records, year, asOfDate = easternDateKey()) => {
  const yearText = String(year || '');
  if (!/^\d{4}$/.test(yearText) || yearText > asOfDate.slice(0, 4)) return [];
  return officialInjuries(records, asOfDate)
    .filter(record => injuryDateKey(record).startsWith(`${yearText}-`) && isOshaRecordable(record));
};
const injuryDataReviewRecords = (records, asOfDate = easternDateKey()) => records.filter(record => {
  const injuryDate = injuryDateKey(record);
  const createdDate = injuryCreatedDateKey(record);
  const potentiallyOfficial = createdDate >= INJURY_PRODUCTION_START || injuryDate >= INJURY_PRODUCTION_START;
  return potentiallyOfficial && (hasInvalidClosureDate(record)
    || !injuryDate
    || !createdDate
    || injuryDate > asOfDate
    || createdDate > asOfDate);
});

module.exports = {
  INJURY_PRODUCTION_START,
  annualOshaInjuries,
  easternDateKey,
  hasInvalidClosureDate,
  injuryCreatedDateKey,
  injuryDataReviewRecords,
  injuryDateKey,
  injuryReportingDate,
  isInjuryDataLive,
  isOpenInjury,
  isOshaRecordable,
  isProductionInjury,
  monthlyInjuries,
  officialInjuries,
  openInjuries,
};
