import { MongoClient, ObjectId } from 'mongodb';
import { buildTerminationEvent, ensureCurrentEmploymentCycle } from './employmentCycles.mjs';

const username = process.env.MONGODB_USERNAME;
const password = process.env.MONGODB_PASSWORD;
const host_name = process.env.MONGODB_HOST;
const database_name = process.env.MONGODB_DATABASE;
const MONGODB_URI = `mongodb+srv://${username}:${password}@${host_name}/?retryWrites=true&w=majority&appName=${database_name}`;

const normalizeNameInput = (value = '') => value
    .replace(/\u3000/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

const escapeRegExp = (value = '') => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const buildCandidateRegex = (normalizedValue) => {
    if (!normalizedValue) {
        return null;
    }

    const pattern = normalizedValue
        .split(' ')
        .map((part) => escapeRegExp(part))
        .join('\\s+');

    return new RegExp(`^\\s*${pattern}\\s*$`, 'i');
};

const validDate = (value = '') => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

const dateOnly = (value) => {
    if (!value) return '';
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
    return String(value).slice(0, 10);
};
const TERMINATION_TYPES = ['Voluntary', 'Involuntary', 'Deceased', 'Retired'];
const POSITION_DISPOSITIONS = ['same_position_replacement', 'interim_coverage', 'recruiting_open', 'responsibilities_redistributed', 'position_eliminated'];

const deleteEmployee = async (firstName, lastName, terminationDate, terminationType, newManagerFirstName = '', newManagerLastName = '', positionDispositionType = '', positionReplacementEmployeeId = '', positionReplacementDate = '') => {
    const client = new MongoClient(MONGODB_URI);

    try {
        const normalizedFirstName = normalizeNameInput(firstName);
        const normalizedLastName = normalizeNameInput(lastName);

        if (!normalizedFirstName || !normalizedLastName || !validDate(terminationDate) || !TERMINATION_TYPES.includes(terminationType)) {
            throw new Error('Error during operation: Employee, a valid Termination Date, and a valid Termination Type are required.');
        }

        await client.connect();
        const db = client.db(database_name);
        const collection = db.collection('employees');

        const candidateFilter = {
            'First Name': { $regex: buildCandidateRegex(normalizedFirstName) },
            'Last Name': { $regex: buildCandidateRegex(normalizedLastName) },
        };

        const candidates = await collection.find(candidateFilter).toArray();
        const exactNormalizedMatches = candidates.filter((employee) => {
            const employeeFirstName = normalizeNameInput(employee['First Name']);
            const employeeLastName = normalizeNameInput(employee['Last Name']);
            return employeeFirstName === normalizedFirstName && employeeLastName === normalizedLastName;
        });

        if (exactNormalizedMatches.length === 0) {
            throw new Error('Error during operation: Employee not found.');
        }

        if (exactNormalizedMatches.length > 1) {
            throw new Error(`Error during operation: Multiple employees matched (${exactNormalizedMatches.length}). Please provide a more specific identifier (e.g. email or phone).`);
        }

        const [employeeToDelete] = exactNormalizedMatches;
        const hireDate = dateOnly(employeeToDelete['Hire Date']);
        const preEmploymentCancellation = Boolean(hireDate && terminationDate < hireDate);
        const directReportFilter = {
            'Supervisor First Name': { $regex: buildCandidateRegex(normalizeNameInput(employeeToDelete['First Name'])) },
            'Supervisor Last Name': { $regex: buildCandidateRegex(normalizeNameInput(employeeToDelete['Last Name'])) },
            'Account Active': 'Active',
            _id: { $ne: employeeToDelete._id },
        };
        const directReportCount = await collection.countDocuments(directReportFilter);
        let replacementManager = null;
        let positionReplacementEmployee = null;
        if (directReportCount > 0) {
            const normalizedManagerFirst = normalizeNameInput(newManagerFirstName);
            const normalizedManagerLast = normalizeNameInput(newManagerLastName);
            if (!normalizedManagerFirst || !normalizedManagerLast) {
                throw new Error(`Error during operation: This employee manages ${directReportCount} active employee(s). A new manager is required.`);
            }
            replacementManager = await collection.findOne({
                'First Name': { $regex: buildCandidateRegex(normalizedManagerFirst) },
                'Last Name': { $regex: buildCandidateRegex(normalizedManagerLast) },
                'Account Active': 'Active',
                _id: { $ne: employeeToDelete._id },
            });
            if (!replacementManager) throw new Error('Error during operation: The selected replacement manager is not an active employee.');
            if (!POSITION_DISPOSITIONS.includes(positionDispositionType)) {
                throw new Error('Error during operation: Select what will happen to the former management position.');
            }
            if (positionDispositionType === 'same_position_replacement') {
                if (!ObjectId.isValid(positionReplacementEmployeeId) || !validDate(positionReplacementDate)) {
                    throw new Error('Error during operation: A confirmed same-position replacement requires the replacement employee and effective date.');
                }
                positionReplacementEmployee = await collection.findOne({ _id: new ObjectId(positionReplacementEmployeeId), 'Account Active': 'Active' });
                if (!positionReplacementEmployee) throw new Error('Error during operation: The selected position replacement is not an active employee.');
            }
        }

        const positionDisposition = directReportCount > 0 ? {
            type: positionDispositionType,
            formerJobTitle: String(employeeToDelete['Job Title'] || '').trim(),
            formerLocation: String(employeeToDelete.Location || '').trim(),
            replacementEmployeeId: positionReplacementEmployee ? String(positionReplacementEmployee._id) : '',
            replacementEmployeeName: positionReplacementEmployee ? `${positionReplacementEmployee['First Name']} ${positionReplacementEmployee['Last Name']}`.trim() : '',
            replacementEffectiveDate: positionReplacementEmployee ? positionReplacementDate : '',
        } : null;

        let result;
        const session = client.startSession();
        try {
            await session.withTransaction(async () => {
                const currentCycle = await ensureCurrentEmploymentCycle(db, employeeToDelete, { session });
                const terminationEvent = buildTerminationEvent({
                    employeeId: employeeToDelete._id,
                    employmentCycleId: currentCycle._id,
                    employee: employeeToDelete,
                    terminationDate,
                    terminationType,
                    directReportCount,
                    replacementManager,
                    preEmploymentCancellation,
                    positionDisposition,
                });
                await db.collection('employee_termination_events').updateOne(
                    { employeeId: String(employeeToDelete._id), employmentCycleId: currentCycle._id, terminationDate },
                    { $setOnInsert: terminationEvent },
                    { upsert: true, session },
                );
                await db.collection('employee_employment_cycles').updateOne(
                    { _id: currentCycle._id },
                    { $set: {
                        status: preEmploymentCancellation ? 'Cancelled Before Start' : 'Terminated',
                        endDate: terminationDate,
                        endType: terminationType,
                        endingSnapshot: terminationEvent.employeeSnapshot,
                        terminationEventId: terminationEvent.eventId,
                        updatedAt: new Date(),
                    } },
                    { session },
                );
                if (replacementManager) {
                    await collection.updateMany(directReportFilter, { $set: {
                        'Supervisor First Name': replacementManager['First Name'],
                        'Supervisor Last Name': replacementManager['Last Name'],
                        'Supervisor Reassigned Date': new Date(),
                    } }, { session });
                }
                result = await collection.updateOne(
                    { _id: employeeToDelete._id },
                    { $set: {
                        'Termination Date': terminationDate,
                        'Termination Type': terminationType,
                        'Position Status': ['Deceased', 'Retired'].includes(terminationType) ? terminationType : 'Terminated',
                        'Account Active': 'Inactive',
                        'HR Platform Termination At': new Date(),
                        'Termination Replacement Manager First Name': replacementManager?.['First Name'] || '',
                        'Termination Replacement Manager Last Name': replacementManager?.['Last Name'] || '',
                        'Termination Reassigned Direct Reports': directReportCount,
                        'Termination Position Disposition': positionDisposition,
                        'Pre-Employment Cancellation': preEmploymentCancellation,
                        'Pre-Employment Cancellation Reason': preEmploymentCancellation ? 'Candidate withdrew before starting employment' : '',
                        'Current Employment Cycle ID': currentCycle._id,
                    } },
                    { session },
                );
            });
        } finally {
            await session.endSession();
        }

        if (result.matchedCount === 0) {
            throw new Error('Error during operation: Employee not found.');
        }

        console.log(`Employee archived as ${terminationType.toLowerCase()} termination effective ${terminationDate}.`);
        console.log(`TERMINATION_RESULT:${JSON.stringify({ success: true, terminationDate, terminationType, reassignedDirectReports: directReportCount, replacementManager: replacementManager ? `${replacementManager['First Name']} ${replacementManager['Last Name']}` : null, positionDisposition })}`);
        return result;
    } catch (error) {
        console.error('Error during operation:', error.message);
        throw error;
    } finally {
        await client.close();
        console.log('Connection to MongoDB closed');
    }
};

if (process.argv.length < 6) {
    console.error('Usage: node deleteEmployee.mjs <firstName> <lastName> <terminationDate> <terminationType> [newManagerFirstName] [newManagerLastName] [positionDisposition] [positionReplacementEmployeeId] [positionReplacementDate]');
    process.exit(1);
}

const firstName = process.argv[2];
const lastName = process.argv[3];
const terminationDate = process.argv[4];
const terminationType = process.argv[5] || '';
const newManagerFirstName = process.argv[6] || '';
const newManagerLastName = process.argv[7] || '';
const positionDispositionType = process.argv[8] || '';
const positionReplacementEmployeeId = process.argv[9] || '';
const positionReplacementDate = process.argv[10] || '';

deleteEmployee(firstName, lastName, terminationDate, terminationType, newManagerFirstName, newManagerLastName, positionDispositionType, positionReplacementEmployeeId, positionReplacementDate)
    .then(() => process.exit(0))
    .catch((error) => {
        console.error(error.message);
        process.exit(1);
    });
