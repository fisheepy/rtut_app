const express = require('express');
const cors = require('cors');
const { exec, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { runtimePolicy, databaseConfig } = require('./runtimePolicy');
const { sendEmail } = require('./mail');
const policy = runtimePolicy();
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const { body, validationResult } = require('express-validator');
const multer = require('multer');
const FAISS_SERVER_URL = (policy.externalAi ? process.env.FAISS_SERVER_URL : null) || (policy.isolated ? "" : "https://rtut-app-faiss-0a3485bd0bc8.herokuapp.com/");
console.log(`🔗 Using FAISS Server URL: ${FAISS_SERVER_URL}`);
const axios = require("axios");

const cron = require('node-cron');
const { DateTime } = require('luxon');
const { format } = require('@fast-csv/format'); 
const { Readable } = require('stream');
const { createPayrollVerificationRouter } = require('./payrollVerification/routes');
const { createInsuranceBreakoutRouter } = require('./insuranceBreakout/routes');
const { createCommissionRosterRouter } = require('./commissionRoster/routes');
const { createTrainingRouter } = require('./training/routes');
const { createKnowledgeDirectoryRouter } = require('./knowledgeDirectory');
const { createKnowledgeReaderAccessRouter } = require('./knowledgeReaderAccess');
const { createTrainingAuthRouter } = require('./training/authRoutes');
const { createWorkInjuryRouter } = require('./workInjury/routes');
const { createAccidentNearMissRouter } = require('./accidentNearMiss/routes');
const { createExecutiveRouter } = require('./executive/routes');
const { createRequireCompensationSession, createRequireExecutiveSession, createRequireHrToolsSession, createRequireTrainingSession, isAuthorizedCompensationEmail, isAuthorizedExecutiveEmail, isAuthorizedHrToolsEmail } = require('./training/access');
const { createHrPlatformRouter } = require('./hrPlatform/routes');
const { ensureNovemberSalaryEmploymentChanges } = require('./hrPlatform/novemberSalaryBackfill');
const { findExistingEmployeeFolderUrl } = require('./hrPlatform/folderInheritance');
const {
    buildEarliestAcceptanceMap,
    employeeForExport,
    resolveAppRegistrationDate,
    shouldActivateRegisteredEmployee,
} = require('./registrationDate');
const {
    clearSessionCookie,
    findAdminByEmail,
    getSessionFromRequest,
    publicSession,
    requireAdminSession,
    setSessionCookie,
    validateOtpAdmin,
    verifyGoogleCredential,
} = require('./adminAuth');

function buildDigestHtml({ etDate, rows }) {
  const total = rows.length;
  const solved = rows.filter(r => r.resolved === true).length;
  const unsolved = total - solved;
  const detail = rows.map((r, i) => `
    <tr>
      <td>${i + 1}</td>
      <td>${r.createdAtET}</td>
      <td>${(r.question || '').replace(/</g, '&lt;')}</td>
      <td>${r.fullName || ''}</td>
      <td>${r.email || ''}</td>
      <td>${r.phone || ''}</td>
      <td>${r.emailed ? 'Yes' : 'No'}</td>
      <td>${r.resolved ? 'Yes' : 'No'}</td>
      <td>${r._id}</td>
    </tr>`).join('');

  return `
  <div style="font-family:system-ui,Segoe UI,Arial,sans-serif">
    <h2>Daily HR Question Debrief(${etDate} EST)</h2>
    <p>Total:<b>${total}</b>;Resolved:<b>${solved}</b>;Unresolved:<b>${unsolved}</b></p>
    <table border="1" cellspacing="0" cellpadding="6">
      <thead>
        <tr>
          <th>#</th><th>Time(ET)</th><th>Question</th><th>Name</th><th>Email</th>
          <th>Phone</th><th>Emailed</th><th>Resolved</th><th>ID</th>
        </tr>
      </thead>
      <tbody>${detail || '<tr><td colspan="9">(No Data)</td></tr>'}</tbody>
    </table>
  </div>`;
}

function rowsToCsvBuffer(rows) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const csv = format({ headers: true })            // ← 用 format()
      .on('data', c => chunks.push(Buffer.from(c)))
      .on('end', () => resolve(Buffer.concat(chunks)))
      .on('error', reject);

    Readable.from(rows.map(r => ({
      created_at_ET: r.createdAtET,
      created_at_UTC: r.createdAtUTC,
      question: r.question || '',
      firstName: r.firstName || '',
      lastName: r.lastName || '',
      fullName: r.fullName || '',
      email: r.email || '',
      phone: r.phone || '',
      emailed: !!r.emailed,
      resolved: !!r.resolved,
      id: r._id,
    }))).pipe(csv);
  });
}

// 统一的发信函数（你已引过 nodemailer，不重复改你现有风格）
const uploadDirectory = path.join(__dirname, 'uploads');

// Create the uploads directory if it doesn't exist
if (!fs.existsSync(uploadDirectory)) {
    fs.mkdirSync(uploadDirectory, { recursive: true });
}

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDirectory);
    },
    filename: (req, file, cb) => {
        cb(null, `${Date.now()}-${file.originalname}`);
    }
});

const upload = multer({ storage });

const app = express();
app.set('query parser', 'extended');
app.use(express.json({ limit: '10mb' }));
app.use(cors());

app.use(express.static(path.join(__dirname, '../client/build'), { index: false }))

// Set the limit to 10MB or more as needed
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

const port = 3101;

const { uri, databaseName: database_name } = databaseConfig();
// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});

async function reconcileHistoricalAppRegistrationDates() {
    const migrationClient = new MongoClient(uri, {
        serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
    });
    try {
        await migrationClient.connect();
        const db = migrationClient.db(database_name);
        const collection = db.collection('employees');
        const employees = await collection.find({}).project({ username: 1, activationDate: 1, 'App Registration Date': 1, 'Account Active': 1, 'Position Status': 1, isActivated: 1 }).toArray();
        const usernames = employees.map(employee => employee.username).filter(Boolean);
        const acceptances = usernames.length
            ? await db.collection('disclaimer acceptances').find({
                accepted: true,
                username: { $in: usernames },
            }).collation({ locale: 'en', strength: 2 }).project({ username: 1, timestamp: 1, accepted: 1 }).toArray()
            : [];
        const earliestAcceptanceByUsername = buildEarliestAcceptanceMap(acceptances);
        const operations = employees.flatMap(employee => {
            const registrationDate = resolveAppRegistrationDate(employee, earliestAcceptanceByUsername);
            const storedDate = employee['App Registration Date'] ? new Date(employee['App Registration Date']) : null;
            const needsRegistrationDate = registrationDate && (!storedDate || Number.isNaN(storedDate.getTime()) || storedDate.getTime() !== registrationDate.getTime());
            const needsActivation = shouldActivateRegisteredEmployee(employee, registrationDate);
            if (!needsRegistrationDate && !needsActivation) return [];
            const update = {};
            if (needsRegistrationDate) update['App Registration Date'] = registrationDate;
            if (needsActivation) update.isActivated = 'true';
            return [{
                updateOne: {
                    filter: { _id: employee._id },
                    update: { $set: update },
                },
            }];
        });
        if (operations.length) await collection.bulkWrite(operations);
        console.log(`App registration date reconciliation completed: ${operations.length} employee record(s) updated.`);
    } catch (error) {
        console.error('App registration date reconciliation failed:', error.message);
    } finally {
        await migrationClient.close();
    }
}

const HISTORICAL_TERMINATION_TYPE_BACKFILL = [
    ['Crystal', 'Blankenship'],
    ['Kyle', 'Condon'],
    ['Samuel', 'Hauxwell'],
    ['Jason', 'Knapp'],
    ['Levi', 'Nation'],
    ['David', 'Robertson'],
    ['Brian', 'Trombley'],
    ['Brandon', 'Zoerhof'],
    ['Jaren', 'Zoerhof'],
];

async function reconcileHistoricalTerminationTypes() {
    const migrationClient = new MongoClient(uri, {
        serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
    });
    try {
        await migrationClient.connect();
        const db = migrationClient.db(database_name);
        const employees = db.collection('employees');
        let updated = 0;
        for (const [firstName, lastName] of HISTORICAL_TERMINATION_TYPE_BACKFILL) {
            const employee = await employees.findOne({
                'First Name': { $regex: new RegExp(`^${firstName}$`, 'i') },
                'Last Name': { $regex: new RegExp(`^${lastName}$`, 'i') },
                $or: [{ 'Position Status': /^terminated$/i }, { 'Termination Date': { $exists: true, $nin: ['', null] } }],
            });
            if (!employee) {
                console.warn(`Historical termination type backfill skipped: ${firstName} ${lastName} was not found as terminated.`);
                continue;
            }
            const result = await employees.updateOne(
                { _id: employee._id, $or: [{ 'Termination Type': { $exists: false } }, { 'Termination Type': { $in: ['', null] } }] },
                { $set: { 'Termination Type': 'Voluntary', 'Termination Type Backfilled At': new Date(), 'Termination Type Backfill Source': 'Administrator confirmed 2026-11-09' } },
            );
            updated += result.modifiedCount;
            await db.collection('employee_hr_termination').updateOne(
                { employeeId: String(employee._id) },
                { $set: { terminationType: 'Voluntary', terminationTypeUpdatedAt: new Date(), terminationTypeUpdatedBy: 'system-historical-backfill' } },
                { upsert: true },
            );
        }
        console.log(`Historical termination type reconciliation completed: ${updated} employee record(s) updated.`);
    } catch (error) {
        console.error('Historical termination type reconciliation failed:', error.message);
    } finally {
        await migrationClient.close();
    }
}

// ======= Daily Digest 主函数（独立连接/独立关闭） =======
async function runDailyDigest(etDateOpt) {
  if (!policy.scheduledJobs) throw new Error('Scheduled jobs are disabled in this environment');
  const TZ = process.env.TIMEZONE || 'America/Detroit';
  const etDate = etDateOpt || DateTime.now().setZone(TZ).minus({ days: 1 }).toISODate(); // 昨日（美东）
  const startET = DateTime.fromISO(etDate, { zone: TZ }).startOf('day');
  const endET   = startET.endOf('day');
  const startUTC = startET.toUTC().toJSDate();
  const endUTC   = endET.toUTC().toJSDate();

  // 用独立 MongoClient，不干扰你其他路由里的 connect/close
  const localClient = new MongoClient(uri, {
    serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
  });

  try {
    await localClient.connect();
    const db = localClient.db(database_name);

    // 幂等（可删）：当天已发过就跳过
    const digests = db.collection('digests');
    const sent = await digests.findOne({ dateET: etDate });
    if (sent && !process.env.DIGEST_FORCE_ON_START) {
      return { ok: true, message: `Already sent for ${etDate}`, skipped: true };
    }

    const docs = await db.collection('hr_questions')
      .find({ created_at: { $gte: startUTC, $lte: endUTC } })
      .sort({ created_at: 1 })
      .toArray();

    const rows = docs.map(d => {
      const createdAtET = DateTime.fromJSDate(d.created_at).setZone(TZ).toFormat('yyyy-LL-dd HH:mm:ss');
      const createdAtUTC = DateTime.fromJSDate(d.created_at).toUTC().toISO();
      const first = (d.firstName || '').trim();
      const last  = (d.lastName || '').trim();
      return {
        _id: String(d._id),
        question: d.question,
        phone: d.phone,
        email: d.email,
        firstName: first,
        lastName: last,
        fullName: [first, last].filter(Boolean).join(' '),
        emailed: d.emailed,
        resolved: d.resolved,
        createdAtET,
        createdAtUTC,
      };
    });

    const html = buildDigestHtml({ etDate, rows });
    const csvBuffer = await rowsToCsvBuffer(rows);
    const to = (process.env.EMAIL_TO || '').split(',').map(s => s.trim()).filter(Boolean);

    if (to.length) {
      await sendEmail({
        to,
        subject: `Daily HR Question Debrief ${etDate}(EST) - Total ${rows.length} Items`,
        html,
        attachments: [{ filename: `questions_${etDate}.csv`, content: csvBuffer, contentType: 'text/csv' }],
      });
    }

    await digests.updateOne(
      { dateET: etDate },
      { $set: { dateET: etDate, count: rows.length, sentAt: new Date(), recipients: to } },
      { upsert: true }
    );

    return { ok: true, count: rows.length, dateET: etDate };
  } catch (err) {
    console.error('❌ Daily digest error:', err);
    const alertTo = (process.env.ALERT_EMAIL || '').split(',').filter(Boolean);
    if (alertTo.length) {
      try {
        await sendEmail({
          to: alertTo,
          subject: '[Error]Daily HR Question Debrief Failed',
          text: String(err && err.stack || err),
        });
      } catch (_) {}
    }
    return { ok: false, error: String(err) };
  } finally {
    await localClient.close();
  }
}

app.get("/status", async (req, res) => {
    try {
        const response = await axios.get(`${FAISS_SERVER_URL}/status`);
        res.json(response.data);
    } catch (error) {
        console.error("❌ Error calling FAISS server:", error.message);
        res.status(500).json({ error: "Could not connect to FAISS server." });
    }
});

// ✅ Route: Chat with AI
app.post("/chat", async (req, res) => {
    console.log("🟢 Received chat request:", req.body);

    try {
        const { query } = req.body;  // ❌ This should be "question"
        if (!query) {
            return res.status(400).json({ error: "Missing 'query' parameter." });
        }

        const response = await axios.post(`${FAISS_SERVER_URL}/chat`, { question: query }, { timeout: 30000 });

        console.log("✅ Chat response received:", response.data);
        return res.json(response.data);
    } catch (error) {
        console.error("❌ Error calling FAISS server:", error.message, error.response?.data);

        if (error.response) {
            return res.status(error.response.status).json(error.response.data);
        }

        return res.status(500).json({ error: "Internal Server Error", details: error.message });
    }
});

app.post('/api/hr-question', async (req, res) => {
  try {
    const { question, phone, email, firstName, lastName } = req.body;
    if (!question) return res.status(400).send('Question is required');

    await client.connect();
    const db = client.db(database_name);

    // 先写入 emailed: false；发邮件成功再改 true（避免“写假”）
    const insert = await db.collection('hr_questions').insertOne({
      question,
      phone,
      email,
      firstName,
      lastName,
      created_at: new Date(),
      emailed: false,
      resolved: false,
    });

    // 组装并发送邮件（如果没配置收件人就跳过）
    const to = (process.env.HR_QUESTION_RECIPIENTS || '').split(',').map(s => s.trim()).filter(Boolean);
    if (to.length) {
      const subject = 'New HR Question Submitted';
      const text = [
        `Question: ${question}`,
        phone ? `Phone: ${phone}` : '',
        email ? `Email: ${email}` : '',
        (firstName || lastName) ? `Name: ${firstName || ''} ${lastName || ''}` : '',
      ].filter(Boolean).join('\n');

      try {
        await sendEmail({ to, subject, text });
        await db.collection('hr_questions').updateOne(
          { _id: insert.insertedId },
          { $set: { emailed: true } }
        );
      } catch (mailErr) {
        console.error('⚠️ 发送单条提交通知失败：', mailErr.message);
        // 不抛出，让提交流程仍然返回 200
      }
    }

    res.status(200).send('Question submitted');
  } catch (err) {
    console.error('Failed to handle HR question', err);
    res.status(500).send('Internal server error');
  } finally {
    await client.close();
  }
});

app.post("/search", async (req, res) => {
    console.log("🟢 Received search request:", req.body);

    try {
        const { query } = req.body;
        const response = await axios.post(`${FAISS_SERVER_URL}/search`, { query }, { timeout: 30000 });

        console.log("✅ Search response received.");
        return res.json(response.data);
    } catch (error) {
        console.error("❌ Error calling FAISS server:", error.message);

        if (error.code === 'ECONNABORTED') {
            return res.status(504).json({ error: "FAISS server timeout. Please try again later." });
        }

        return res.status(500).json({ error: "Internal Server Error" });
    }
});

// Dedicated read-only catalogue for Knowledge Sharing; disabled without its own credential.
app.use('/api/knowledge-directory', createKnowledgeDirectoryRouter({ uri, databaseName: database_name }));
app.use('/api/knowledge-reader-access', createKnowledgeReaderAccessRouter({ uri, databaseName: database_name }));

app.get('/employees', cors(), requireAdminSession, async (req, res, next) => {
    const loginName = req.adminSession;
    try {
        // Connect to MongoDB
        await client.connect();
        console.log('Connected to MongoDB');

        // Access the database
        const db = client.db(database_name);
        const { applyDueEmployeeChanges } = await import('./effectiveEmployeeChanges.mjs');
        await applyDueEmployeeChanges(db);
        const collection = db.collection('employees');

        // Query database to retrieve data with "Account Active" = 'Active'
        const data = await collection.find({ "Account Active": "Active" }).toArray();

        // Check if data is retrieved
        if (!data || data.length === 0) {
            console.error('No data found in MongoDB collection');
            res.status(404).send('No Data Found');
            return;
        }

        const usernames = data.map(employee => employee.username).filter(Boolean);
        const acceptanceRecords = usernames.length
            ? await db.collection('disclaimer acceptances').find({
                accepted: true,
                username: { $in: usernames },
            }).collation({ locale: 'en', strength: 2 }).project({ username: 1, timestamp: 1, accepted: 1 }).toArray()
            : [];
        const earliestAcceptanceByUsername = buildEarliestAcceptanceMap(acceptanceRecords);
        const registrationDateUpdates = [];
        const exportData = data.map(employee => {
            const registrationDate = resolveAppRegistrationDate(employee, earliestAcceptanceByUsername);
            const storedDate = employee['App Registration Date'] ? new Date(employee['App Registration Date']) : null;
            const needsRegistrationDate = registrationDate && (!storedDate || Number.isNaN(storedDate.getTime()) || storedDate.getTime() !== registrationDate.getTime());
            const needsActivation = shouldActivateRegisteredEmployee(employee, registrationDate);
            if (needsRegistrationDate || needsActivation) {
                const update = {};
                if (needsRegistrationDate) update['App Registration Date'] = registrationDate;
                if (needsActivation) update.isActivated = 'true';
                registrationDateUpdates.push({
                    updateOne: {
                        filter: { _id: employee._id },
                        update: { $set: update },
                    },
                });
            }
            return employeeForExport(needsActivation ? { ...employee, isActivated: 'true' } : employee, registrationDate);
        });
        if (registrationDateUpdates.length) await collection.bulkWrite(registrationDateUpdates);

        // Check if the user is a root user
        const adminCollection = db.collection('admins');
        const admins = await adminCollection.find().toArray();
        const isAdmin = admins.some(admin =>
            admin['First Name'] === loginName.firstName &&
            admin['Last Name'] === loginName.lastName
        );
        const isRoot = admins.some(admin =>
            admin['First Name'] === loginName.firstName &&
            admin['Last Name'] === loginName.lastName &&
            admin['Type'] === 'root'
        );

        let filteredData = [];

        if (isRoot) {
            filteredData = exportData;
        } else if (isAdmin) {
            // User is not a root user, filter data accordingly
            filteredData = exportData.filter(employee => isSupervisorOrSubordinate(employee, loginName, exportData));
        }

        // Send filtered data as JSON response
        res.json(filteredData);
    } catch (error) {
        console.error('Error:', error);
        res.status(500).send('Internal Server Error');
    } finally {
        // Close the MongoDB connection
        await client.close();
        console.log('Connection to MongoDB closed');
    }

    // Function to check if an employee is the supervisor or subordinate of the given login name
    function isSupervisorOrSubordinate(employee, loginName, allEmployees) {
        if (employee["Supervisor First Name"].toUpperCase() === loginName.firstName.toUpperCase() &&
            employee["Supervisor Last Name"].toUpperCase() === loginName.lastName.toUpperCase()) {
            return true; // Employee directly reports to the login user
        } else {
            // Check recursively if the supervisor's supervisor is the login user
            const supervisor = allEmployees.find(emp => emp["First Name"] === employee["Supervisor First Name"] &&
                emp["Last Name"] === employee["Supervisor Last Name"]);
            if (supervisor) {
                return isSupervisorOrSubordinate(supervisor, loginName, allEmployees);
            }
        }
        return false;
    }
});

app.get('/app-registration-summary', cors(), requireAdminSession, async (req, res) => {
    const summaryClient = new MongoClient(uri, {
        serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
    });
    try {
        await summaryClient.connect();
        const db = summaryClient.db(database_name);
        const employees = await db.collection('employees').find({ 'Account Active': 'Active' }).toArray();
        const eligible = employees.filter(employee => {
            const name = `${employee['First Name'] || ''} ${employee['Last Name'] || ''}`.trim().toLowerCase();
            return name !== 'yang yang' && !name.split(/\s+/).some(part => /^test\d*$/.test(part));
        });
        const usernames = eligible.map(employee => employee.username).filter(Boolean);
        const acceptances = usernames.length
            ? await db.collection('disclaimer acceptances').find({ accepted: true, username: { $in: usernames } })
                .collation({ locale: 'en', strength: 2 }).project({ username: 1, timestamp: 1, accepted: 1 }).toArray()
            : [];
        const earliestAcceptanceByUsername = buildEarliestAcceptanceMap(acceptances);
        const registered = eligible.filter(employee => {
            const activated = String(employee.isActivated ?? '').trim().toLowerCase() === 'true';
            return activated || Boolean(resolveAppRegistrationDate(employee, earliestAcceptanceByUsername));
        });
        return res.json({ eligible: eligible.length, registered: registered.length, rate: eligible.length ? registered.length / eligible.length : 0 });
    } catch (error) {
        console.error('Unable to calculate Company App registration summary:', error);
        return res.status(500).json({ error: 'Company App registration summary could not be calculated.' });
    } finally {
        await summaryClient.close().catch(() => {});
    }
});

app.get('/notifications', cors(), requireAdminSession, async (req, res, next) => {
    const loginName = req.adminSession;
    try {
        // Connect to MongoDB
        await client.connect();
        console.log('Connected to MongoDB');

        // Access the database
        const db = client.db(database_name);
        const collection = db.collection('notifications');

        // Query database to retrieve notification data
        const data = await collection.find().toArray();

        // Check if data is retrieved
        if (!data || data.length === 0) {
            console.error('No data found in MongoDB collection');
            res.status(404).send('No Data Found');
            return;
        }

        // Check if the user is a root user
        const adminCollection = db.collection('admins');
        const admins = await adminCollection.find().toArray();
        const isAdminRoot = admins.some(admin =>
            admin['First Name'] === loginName.firstName &&
            admin['Last Name'] === loginName.lastName &&
            admin['Type'] === 'root'
        );

        if (isAdminRoot) {
            // If the user is root, return all notification data
            res.json(data);
        } else {
            // Filter the notifications to only show the ones created by this admin
            const filteredData = data.filter(notification =>
                notification.adminUser?.firstName === loginName.firstName &&
                notification.adminUser?.lastName === loginName.lastName
            );

            if (filteredData.length > 0) {
                res.json(filteredData);
            } else {
                res.status(401).send('Not Authorized');
            }
        }
    } catch (error) {
        console.error('Error:', error);
        res.status(500).send('Internal Server Error');
    } finally {
        // Close the MongoDB connection
        await client.close();
        console.log('Connection to MongoDB closed');
    }
});

app.get('/surveys', cors(), requireAdminSession, async (req, res, next) => {
    const loginName = req.adminSession;
    try {
        // Connect to MongoDB
        await client.connect();
        console.log('Connected to MongoDB');

        // Access the database
        const db = client.db(database_name);
        const collection = db.collection('survey forms');

        // Query database to retrieve data
        const data = await collection.find().toArray();

        // Check if data is retrieved
        if (!data || data.length === 0) {
            console.error('No data found in MongoDB collection');
            res.status(404).send('No Data Found');
            return;
        }

        // Check if the user is a root user
        const adminCollection = db.collection('admins');
        const admins = await adminCollection.find().toArray();
        const isAdminRoot = admins.some(admin =>
            admin['First Name'] === loginName.firstName &&
            admin['Last Name'] === loginName.lastName &&
            admin['Type'] === 'root'
        );

        if (isAdminRoot) {
            // If the user is root, return all survey data
            res.json(data);
        } else {
            // Filter the surveys to only show the ones created by this admin
            const filteredData = data.filter(survey =>
                survey.adminUser?.firstName === loginName.firstName &&
                survey.adminUser?.lastName === loginName.lastName
            );

            if (filteredData.length > 0) {
                res.json(filteredData);
            } else {
                res.status(401).send('Not Authorized');
            }
        }
    } catch (error) {
        console.error('Error:', error);
        res.status(500).send('Internal Server Error');
    } finally {
        // Close the MongoDB connection
        await client.close();
        console.log('Connection to MongoDB closed');
    }
});


app.get('/events', cors(), requireAdminSession, async (req, res, next) => {
    const loginName = req.adminSession;
    try {
        // Connect to MongoDB
        await client.connect();
        console.log('Connected to MongoDB');

        // Access the database
        const db = client.db(database_name);
        const collection = db.collection('events');

        // Query database to retrieve data
        const data = await collection.find().toArray();

        // Check if data is retrieved
        if (!data || data.length === 0) {
            console.error('No data found in MongoDB collection');
            res.status(404).send('No Data Found');
            return;
        }

        // Check if the user is a root user
        const adminCollection = db.collection('admins');
        const admins = await adminCollection.find().toArray();
        const isAdmin = admins.some(admin =>
            admin['First Name'] === loginName.firstName &&
            admin['Last Name'] === loginName.lastName &&
            admin['Type'] === 'root'
        );
        // Filter data based on user's admin status

        if (isAdmin) {
            res.json(data);
        }
        else {
            res.status(401).send('Not Authorized');
        }
    } catch (error) {
        console.error('Error:', error);
        res.status(500).send('Internal Server Error');
    } finally {
        // Close the MongoDB connection
        await client.close();
        console.log('Connection to MongoDB closed');
    }
});

app.get('/survey-results/:surveyId', cors(), requireAdminSession, async (req, res, next) => {
    const { surveyId } = req.params;
    const loginName = req.adminSession;

    try {
        // Connect to MongoDB
        await client.connect();
        console.log('Connected to MongoDB');

        // Access the database
        const db = client.db(database_name);
        const collection = db.collection('survey results');

        // Query database to retrieve data
        const data = await collection.find({ UID: surveyId }).toArray();

        // Check if data is retrieved
        if (!data || data.length === 0) {
            console.error('No data found in MongoDB collection');
            res.status(404).send('No Data Found');
            return;
        }

        // Access the admin collection
        const adminCollection = db.collection('admins');
        const admins = await adminCollection.find().toArray();

        // Check if the user is a root admin
        const isAdminRoot = admins.some(admin =>
            admin['First Name'] === loginName.firstName &&
            admin['Last Name'] === loginName.lastName &&
            admin['Type'] === 'root'
        );

        // If the user is root, return all data
        if (isAdminRoot) {
            res.json(data);
        } else {
            // If the user is not root, check if they are the sender of the survey
            const filteredData = data.filter(survey =>
                survey.adminUser?.firstName === loginName.firstName &&
                survey.adminUser?.lastName === loginName.lastName
            );

            if (filteredData.length > 0) {
                res.json(filteredData);
            } else {
                res.status(401).send('Not Authorized to view this survey');
            }
        }
    } catch (error) {
        console.error('Error:', error);
        res.status(500).send('Internal Server Error');
    } finally {
        // Close the MongoDB connection
        await client.close();
        console.log('Connection to MongoDB closed');
    }
});


async function updateEmployeeInDatabase(employeeId, updatedEmployee, adminSession) {
    try {
        await client.connect();
        const db = client.db(database_name);
        const collection = db.collection('employees');
        const { _id, _employmentChange = {}, Name, Supervisor, ...submittedEmployee } = updatedEmployee;
        const allowedFields = new Set([
            'First Name', 'Last Name', 'Hire Date', 'Position Status', 'Home Department', 'Supervisor First Name',
            'Supervisor Last Name', 'Job Title', 'Location', 'Email', 'Phone',
            'EEOC Establishment', 'Worker Category', 'Pay Category',
        ]);
        const selectedFields = Array.isArray(_employmentChange.changedFields)
            ? _employmentChange.changedFields.filter(field => allowedFields.has(field)) : [];
        const payroll = _employmentChange.payroll === true;
        const insurance = _employmentChange.insurance === true;
        const retirement = _employmentChange.retirement === true;
        const newPayRateType = String(_employmentChange.payRateType || '').trim();
        const newPayRate = String(_employmentChange.newPayRate || '').trim();
        const trackingOnlyRequest = payroll || insurance || retirement;
        if (!selectedFields.length && !trackingOnlyRequest) return { found: false, error: 'Select at least one employee information change or choose Payroll, Insurance, or 401(k) tracking.' };
        if (payroll && !['Hourly Rate', 'Annual Salary'].includes(newPayRateType)) {
            return { found: true, error: 'Payroll Change Needed requires Hourly Rate or Annual Salary.' };
        }
        if (payroll && (!/^\d+(\.\d{1,2})?$/.test(newPayRate) || Number(newPayRate) <= 0)) {
            return { found: true, error: 'Payroll Change Needed requires a valid positive new Pay Rate with no more than two decimal places.' };
        }
        const existing = await collection.findOne({ _id: new ObjectId(employeeId) });
        if (!existing) return { found: false };
        const employeeUpdate = Object.fromEntries(selectedFields.map(field => [field, submittedEmployee[field] == null ? '' : String(submittedEmployee[field]).trim()]));
        if (selectedFields.includes('Supervisor First Name') || selectedFields.includes('Supervisor Last Name')) {
            const supervisorFirstName = employeeUpdate['Supervisor First Name'] ?? String(existing['Supervisor First Name'] || '').trim();
            const supervisorLastName = employeeUpdate['Supervisor Last Name'] ?? String(existing['Supervisor Last Name'] || '').trim();
            const supervisor = await collection.findOne({
                _id: { $ne: new ObjectId(employeeId) },
                'First Name': { $regex: `^${supervisorFirstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
                'Last Name': { $regex: `^${supervisorLastName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
                'Account Active': /^active$/i,
                'Position Status': { $not: /^(terminated|inactive)$/i },
                $or: [{ 'Termination Date': { $exists: false } }, { 'Termination Date': '' }, { 'Termination Date': null }],
            });
            if (!supervisor) return { found: true, error: 'Supervisor must be another current Active or Leave employee.' };
            employeeUpdate['Supervisor First Name'] = String(supervisor['First Name'] || '').trim();
            employeeUpdate['Supervisor Last Name'] = String(supervisor['Last Name'] || '').trim();
        }
        if (selectedFields.includes('Position Status') && !/^(active|leave)$/i.test(employeeUpdate['Position Status'])) {
            return { found: true, error: 'Status can only be changed to Active or Leave here. Use Terminate Employee for employee separations.' };
        }
        const resultingPayCategory = String(employeeUpdate['Pay Category'] ?? existing['Pay Category'] ?? '').trim();
        if (payroll && /hourly/i.test(resultingPayCategory) && newPayRateType !== 'Hourly Rate') {
            return { found: true, error: 'Hourly Pay Category requires the new rate to use Hourly Rate.' };
        }
        if (payroll && /salary/i.test(resultingPayCategory) && newPayRateType !== 'Annual Salary') {
            return { found: true, error: 'Salary Pay Category requires the new rate to use Annual Salary.' };
        }
        const changes = selectedFields
            .filter(field => String(existing[field] || '').trim() !== String(employeeUpdate[field] || '').trim())
            .map(field => ({ field, from: existing[field] || '', to: employeeUpdate[field] || '' }));
        if (payroll) {
            const currentRate = Number(existing['Pay Rate']);
            const currentType = String(existing['Pay Rate Type'] || existing['Pay Category'] || '').trim();
            const formatRate = (type, rate) => {
                if (!Number.isFinite(Number(rate)) || Number(rate) <= 0) return 'Not recorded';
                return `${type || 'Pay Rate'}: ${new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(Number(rate))}`;
            };
            if (currentType !== newPayRateType || currentRate !== Number(newPayRate)) {
                changes.push({ field: 'Pay Rate', from: formatRate(currentType, currentRate), to: formatRate(newPayRateType, newPayRate) });
            }
        }
        const effectiveDate = String(_employmentChange.effectiveDate || '').trim();
        const managementDepartureFields = new Set(['Job Title', 'Location', 'Home Department']);
        const managementRoleDeparture = changes.some(change => managementDepartureFields.has(change.field))
            && await collection.countDocuments({
                'Supervisor First Name': { $regex: `^${String(existing['First Name'] || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
                'Supervisor Last Name': { $regex: `^${String(existing['Last Name'] || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
                'Account Active': /^active$/i,
                _id: { $ne: existing._id },
            }) > 0;
        const allowedDispositionTypes = new Set(['same_position_replacement', 'interim_coverage', 'recruiting_open', 'responsibilities_redistributed', 'position_eliminated']);
        const positionDisposition = _employmentChange.positionDisposition && typeof _employmentChange.positionDisposition === 'object'
            ? {
                type: String(_employmentChange.positionDisposition.type || '').trim(),
                replacementEmployeeId: String(_employmentChange.positionDisposition.replacementEmployeeId || '').trim(),
                replacementEmployeeName: String(_employmentChange.positionDisposition.replacementEmployeeName || '').trim(),
                replacementEffectiveDate: String(_employmentChange.positionDisposition.replacementEffectiveDate || '').trim(),
                formerJobTitle: String(existing['Job Title'] || '').trim(),
                formerLocation: String(existing.Location || '').trim(),
            } : null;
        if (managementRoleDeparture && (!positionDisposition || !allowedDispositionTypes.has(positionDisposition.type))) {
            return { found: true, error: 'Select what will happen to the former management position.' };
        }
        if (managementRoleDeparture && positionDisposition.type === 'same_position_replacement'
            && (!positionDisposition.replacementEmployeeId || !/^\d{4}-\d{2}-\d{2}$/.test(positionDisposition.replacementEffectiveDate))) {
            return { found: true, error: 'A confirmed same-position replacement requires the replacement employee and effective date.' };
        }
        if (managementRoleDeparture && positionDisposition.type === 'same_position_replacement') {
            const replacementObjectId = ObjectId.isValid(positionDisposition.replacementEmployeeId) ? new ObjectId(positionDisposition.replacementEmployeeId) : null;
            const confirmedReplacement = replacementObjectId ? await collection.findOne({ _id: replacementObjectId, 'Account Active': /^active$/i }) : null;
            if (!confirmedReplacement) return { found: true, error: 'The selected position replacement is not a current active employee.' };
            positionDisposition.replacementEmployeeName = [confirmedReplacement['First Name'], confirmedReplacement['Last Name']].filter(Boolean).join(' ');
        }
        const { recordEffectiveEmployeeChanges } = await import('./effectiveEmployeeChanges.mjs');
        let effectiveChangeResult = { scheduled: false, fields: [] };
        try {
            effectiveChangeResult = await recordEffectiveEmployeeChanges(db, {
                employeeId,
                changes,
                effectiveDate,
                createdBy: adminSession?.email || '',
                positionDisposition: managementRoleDeparture ? positionDisposition : null,
            });
        } catch (error) {
            return { found: true, error: error.message };
        }
        if (!changes.length && !trackingOnlyRequest) return { found: true, changed: false, error: 'The selected information has not changed.' };
        // Phone is live roster/contact information. It updates Company App and is
        // therefore reflected in Training, but it is not an HR employment-change task.
        const employmentChanges = changes.filter(change => change.field !== 'Phone');
        const scheduledFields = new Set(effectiveChangeResult.scheduled ? effectiveChangeResult.fields : []);
        const immediateEmployeeUpdate = Object.fromEntries(Object.entries(employeeUpdate).filter(([field]) => !scheduledFields.has(field)));
        const databaseUpdate = {
            ...immediateEmployeeUpdate,
            ...(payroll ? {
                'Pay Rate Type': newPayRateType,
                'Pay Rate': Number(newPayRate),
                'Pay Rate Updated At': new Date(),
                'Pay Rate Updated By': adminSession?.email || '',
            } : {}),
        };
        const result = changes.length
            ? await collection.updateOne(
                { _id: new ObjectId(employeeId) },
                { $set: databaseUpdate }
            )
            : { modifiedCount: 0 };
        const statusChange = effectiveChangeResult.scheduled ? null : changes.find(change => change.field === 'Position Status');
        if (statusChange && /^leave$/i.test(statusChange.to)) {
            const inheritedEmployeeFolderUrl = await findExistingEmployeeFolderUrl(db, employeeId);
            await db.collection('employee_hr_leave').updateOne(
                { employeeId, active: true },
                {
                    $set: { active: true, employeeStatus: 'Leave', lastStatusChangedAt: new Date(), lastStatusChangedBy: adminSession?.email || '', employeeSnapshot: { ...existing, ...employeeUpdate } },
                    $setOnInsert: { employeeId, leaveStartedAt: new Date(), createdAt: new Date(), createdBy: adminSession?.email || '', medicalFolderUrl: inheritedEmployeeFolderUrl },
                    $unset: { returnedAt: '', returnedBy: '' },
                },
                { upsert: true },
            );
        } else if (statusChange && /^active$/i.test(statusChange.to)) {
            // Returning to Active does not close the HR leave case. HR may still
            // have follow-up work, so a separate Leave action will close it later.
            await db.collection('employee_hr_leave').updateMany(
                { employeeId, active: true },
                { $set: { employeeStatus: 'Active', returnedAt: new Date(), returnedBy: adminSession?.email || '', lastStatusChangedAt: new Date(), lastStatusChangedBy: adminSession?.email || '' } },
            );
        }
        const statusOnlyRouting = employmentChanges.length === 1 && employmentChanges[0].field === 'Position Status'
            && !payroll && !insurance && !retirement
            && /^(active|leave)$/i.test(String(employmentChanges[0].to || '').trim());
        const createEmploymentChange = !statusOnlyRouting && (employmentChanges.length > 0 || trackingOnlyRequest);
        if (createEmploymentChange) {
            // Start each Employment Change cycle with the employee folder already
            // recorded during New Hire. This is a one-time copy: later edits to
            // either workflow remain independent and are never overwritten here.
            const inheritedEmployeeFolderUrl = await findExistingEmployeeFolderUrl(db, employeeId);
            await db.collection('employee_hr_employment_change').insertOne({
                employeeId,
                employeeName: [employeeUpdate['First Name'] ?? existing['First Name'], employeeUpdate['Last Name'] ?? existing['Last Name']].filter(Boolean).join(' '),
                employeeEmail: employeeUpdate.Email ?? existing.Email ?? '',
                payCategory: employeeUpdate['Pay Category'] ?? existing['Pay Category'] ?? '',
                effectiveDate,
                reason: String(_employmentChange.reason || '').trim(),
                employeeFolderUrl: inheritedEmployeeFolderUrl, followUpIssues: false, followUpNotes: '', followUpUntil: '',
                changes: employmentChanges,
                requestedPayRate: payroll ? { type: newPayRateType, amount: Number(newPayRate) } : null,
                requestedTracking: { payroll, insurance, retirement },
                positionDisposition: managementRoleDeparture ? positionDisposition : null,
                tasks: {
                    file: { required: true, checkedAt: null, checkedBy: '', finalReviewedAt: null, finalReviewedBy: '' },
                    payroll: { required: payroll, applicable: payroll ? null : false, actionDate: '', checkedAt: null, checkedBy: '', finalReviewedAt: null, finalReviewedBy: '' },
                    insurance: { required: insurance, applicable: insurance ? null : false, actionDate: '', checkedAt: null, checkedBy: '' },
                    retirement: { required: retirement, applicable: retirement ? null : false, actionDate: '', checkedAt: null, checkedBy: '' },
                    followUp: { required: false, checkedAt: null, checkedBy: '', finalReviewedAt: null, finalReviewedBy: '' },
                },
                createdAt: new Date(), createdBy: adminSession?.email || '',
            });
        }
        return { found: true, changed: result.modifiedCount > 0, tracked: createEmploymentChange, leaveRouted: statusOnlyRouting, scheduled: effectiveChangeResult.scheduled, effectiveDate };
    } catch (error) {
        console.error('Error updating employee in database:', error);
        throw error;
    } finally {
        await client.close();
    }
}

app.put('/employees/:id', requireAdminSession, async (req, res) => {
    const employeeId = req.params.id;
    const updatedEmployee = req.body;

    try {
        const result = await updateEmployeeInDatabase(employeeId, updatedEmployee, req.adminSession);
        if (result.error) {
            res.status(400).send(result.error);
        } else if (result.found) {
            res.status(200).json({ message: result.scheduled ? `Employee change scheduled for ${result.effectiveDate}` : 'Employee updated successfully', tracked: result.tracked === true, scheduled: result.scheduled === true, effectiveDate: result.effectiveDate || '' });
        } else {
            res.status(404).send('Employee not found');
        }
    } catch (error) {
        res.status(500).send('Error updating employee');
    }
});

// Define a route to handle the POST request for executing the script
app.post('/call-function-send-event', requireAdminSession, (req, res) => {
    const { endDate, location, startDate, title, allDay, detail, selectedEmployees } = req.body.data;
    const adminUser = req.adminSession;
    const creator = getOperatorDisplayName(adminUser);
    const selectedEmployeesJSON = JSON.stringify(selectedEmployees);

    // Write the JSON string to a temporary file
    const tempFilePath = path.join(__dirname, 'temp', 'selectedEmployees.json');
    fs.writeFileSync(tempFilePath, selectedEmployeesJSON);
    exec(`node ./backend/server/sendEvent.mjs "${creator}" "${endDate}" "${location}" "${startDate}" "${title}" "${allDay}" "${detail}" "${tempFilePath}"`, async (error, stdout, stderr) => {
        if (error) {
            console.error(`Error executing script: ${error.message}`);
            await logOperationToDatabase({
                action: 'send_event',
                adminUser,
                selectedEmployees,
                payloadSummary: { title, location, allDay, isRecurring: false },
                status: 'failed',
                errorMessage: error.message,
            });
            res.status(500).send(`Internal Server Error: ${error.message}`);
            return;
        }

        await logOperationToDatabase({
            action: 'send_event',
            adminUser,
            selectedEmployees,
            payloadSummary: { title, location, allDay, isRecurring: false },
            status: 'success',
        });
        res.status(200).send('Script executed successfully');
    });
});

// Define a route to handle the POST request for deleting an event
app.post('/call-function-delete-event', requireAdminSession, (req, res) => {
    const { eventId } = req.body;

    exec(`node ./backend/server/deleteEvent.mjs "${eventId}"`, (error, stdout, stderr) => {
        if (error) {
            console.error(`Error executing script: ${error.message}`);
            res.status(500).send(`Internal Server Error: ${error.message}`);
            return;
        }

        res.status(200).send('Event deleted successfully');
    });
});

// Define a route to handle the POST request for updating an event
app.post('/call-function-update-event', requireAdminSession, (req, res) => {
    const { eventId, updatedEvent } = req.body;

    const tempFilePath = path.join(__dirname, 'temp', 'updatedEvent.json');
    fs.writeFileSync(tempFilePath, JSON.stringify(updatedEvent));

    exec(`node ./backend/server/updateEvent.mjs "${eventId}" "${tempFilePath}"`, (error, stdout, stderr) => {
        if (error) {
            console.error(`Error executing script: ${error.message}`);
            res.status(500).send(`Internal Server Error: ${error.message}`);
            return;
        }

        res.status(200).send('Event updated successfully');
    });
});

app.post('/call-function-send-one-time-code', async (req, res) => {
    const { firstName, lastName } = req.body;

    try {
        // Connect to MongoDB
        await client.connect();
        console.log('Connected to MongoDB');
        // Check if the user is an admin
        const adminCollection = client.db(database_name).collection('admins');
        const isAdmin = await adminCollection.findOne({
            "Last Name": lastName,
            "First Name": firstName
        });

        if (isAdmin) {
            // Execute the script to send the one-time code
            exec(`node ./backend/server/sendOTC.mjs "${firstName}" "${lastName}"`, (error, stdout, stderr) => {
                if (error) {
                    console.error(`Error executing script: ${error.message}`);
                    res.status(500).send(`Internal Server Error: ${error.message}`);
                    return;
                }

                res.status(200).send('Script executed successfully');
            });
        } else {
            // User is not an admin, respond with an error message
            res.status(403).send('You are not authorized to request a one-time code');
        }
    } catch (error) {
        console.error('Error:', error);
        res.status(500).send('Internal Server Error');
    } finally {
        // Close the MongoDB connection
        await client.close();
        console.log('Connection to MongoDB closed');
    }
});

app.post('/call-function-validate-log-in', async (req, res) => {
    const { firstName, lastName, enteredCode } = req.body;

    const localClient = new MongoClient(uri, {
        serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
    });

    try {
        await localClient.connect();
        const db = localClient.db(database_name);
        const admin = await validateOtpAdmin(db, firstName, lastName, enteredCode);

        if (!admin) {
            return res.status(401).send("Login failed: Invalid code or code expired");
        }

        setSessionCookie(res, admin);
        return res.status(200).send("Login successful");
    } catch (error) {
        console.error('Admin OTP login failed:', error);
        return res.status(500).send(`Internal Server Error: ${error.message}`);
    } finally {
        await localClient.close();
    }
});

app.get('/api/admin-auth/me', (req, res) => {
    const session = getSessionFromRequest(req);
    if (!session) return res.status(401).json({ authenticated: false });
    return res.json({ authenticated: true, user: publicSession(session) });
});

async function getAdminAuthConfig(db) {
    const config = await db.collection('app_config').findOne({
        $or: [{ key: 'adminAuth' }, { _id: 'adminAuth' }]
    });

    return {
        googleClientId: config?.googleClientId || config?.googleOAuthClientId || process.env.GOOGLE_CLIENT_ID || '',
    };
}

app.get('/api/admin-auth/config', async (req, res) => {
    const localClient = new MongoClient(uri, {
        serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
    });

    try {
        await localClient.connect();
        const db = localClient.db(database_name);
        const config = await getAdminAuthConfig(db);
        res.json({ googleClientId: config.googleClientId });
    } catch (error) {
        console.error('Failed to load admin auth config:', error);
        res.json({ googleClientId: process.env.GOOGLE_CLIENT_ID || '' });
    } finally {
        await localClient.close();
    }
});

app.post('/api/admin-auth/request-code', async (req, res) => {
    const { firstName, lastName } = req.body;
    const localClient = new MongoClient(uri, {
        serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
    });

    try {
        await localClient.connect();
        const adminCollection = localClient.db(database_name).collection('admins');
        const isAdmin = await adminCollection.findOne({
            "Last Name": lastName,
            "First Name": firstName
        });

        if (!isAdmin) {
            return res.status(403).json({ error: 'You are not authorized to request a one-time code' });
        }

        exec(`node ./backend/server/sendOTC.mjs "${firstName}" "${lastName}"`, (error) => {
            if (error) {
                console.error(`Error executing script: ${error.message}`);
                return res.status(500).json({ error: error.message });
            }
            return res.json({ ok: true });
        });
    } catch (error) {
        console.error('Error:', error);
        res.status(500).json({ error: error.message });
    } finally {
        await localClient.close();
    }
});

app.post('/api/admin-auth/logout', (req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
});

app.post('/api/admin-auth/otp-login', async (req, res) => {
    const { firstName, lastName, enteredCode } = req.body;
    const localClient = new MongoClient(uri, {
        serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
    });

    try {
        await localClient.connect();
        const db = localClient.db(database_name);
        const admin = await validateOtpAdmin(db, firstName, lastName, enteredCode);

        if (!admin) {
            return res.status(401).json({ error: 'Invalid code or code expired' });
        }

        setSessionCookie(res, admin);
        return res.json({ user: publicSession(getSessionFromRequest(req)) || {
            firstName: admin['First Name'],
            lastName: admin['Last Name'],
            email: admin.Email || admin.email || admin['Google Email'] || null,
            type: admin.Type || 'admin',
        } });
    } catch (error) {
        console.error('Admin OTP login failed:', error);
        return res.status(500).json({ error: error.message });
    } finally {
        await localClient.close();
    }
});

app.post('/api/admin-auth/google', async (req, res) => {
    const { credential } = req.body;
    if (!credential) return res.status(400).json({ error: 'Missing Google credential.' });

    const localClient = new MongoClient(uri, {
        serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
    });

    try {
        await localClient.connect();
        const db = localClient.db(database_name);
        const config = await getAdminAuthConfig(db);
        const googleUser = await verifyGoogleCredential(credential, config.googleClientId);
        const admin = await findAdminByEmail(db, googleUser.email);

        if (!admin) {
            return res.status(403).json({ error: 'This Google account is not authorized for RTUT Admin.' });
        }

        setSessionCookie(res, admin);
        return res.json({
            user: {
                firstName: admin['First Name'],
                lastName: admin['Last Name'],
                email: googleUser.email,
                type: admin.Type || 'admin',
            },
        });
    } catch (error) {
        console.error('Google admin login failed:', error);
        return res.status(401).json({ error: error.message });
    } finally {
        await localClient.close();
    }
});

app.get('/call-function-generate-user-names', requireAdminSession, async (req, res) => {
    // Execute the script
    exec(`node ./backend/server/generateUserNames.mjs`, (error, stdout, stderr) => {
        if (error) {
            console.error(`Error executing script: ${error.message}`);
            res.status(500).send(`Internal Server Error: ${error.message}`);
            return;
        }
        if (stdout.includes("Generate UserNames successful!")) {
            res.status(200).send("Generate UserNames successful!");
        } else {
            res.status(401).send("Generate UserNames error!");
        }
    });
});

app.post('/call-function-send-onboarding', requireAdminSession, async (req, res) => {
    const selectedEmployees = req.body.batch;
    // Construct the JSON string with proper formatting
    const selectedEmployeesJSON = JSON.stringify(selectedEmployees);

    // Write the JSON string to a temporary file
    const tempFilePath = path.join(__dirname, 'temp', 'selectedEmployees.json');
    fs.writeFileSync(tempFilePath, selectedEmployeesJSON);

    exec(`node ./backend/server/sendOnboarding.mjs "${tempFilePath}"`, async (error, stdout, stderr) => {
        if (error) {
            console.error(`Error executing script: ${error.message}`);
            await logOperationToDatabase({
                action: 'send_onboarding',
                adminUser: req.adminSession,
                selectedEmployees,
                payloadSummary: {},
                status: 'failed',
                errorMessage: error.message,
            });
            res.status(500).send(`Internal Server Error: ${error.message}`);
            return;
        }

        await logOperationToDatabase({
            action: 'send_onboarding',
            adminUser: req.adminSession,
            selectedEmployees,
            payloadSummary: {},
            status: 'success',
        });
        res.status(200).send('Script executed successfully');
    });
});

app.post('/call-function-reset-login-credentials', requireAdminSession, async (req, res) => {
    const employeeId = String(req.body?.employeeId || '').trim();
    let resetClient;
    let employee;
    try {
        if (!ObjectId.isValid(employeeId)) {
            return res.status(400).json({ message: 'Select a valid employee.' });
        }

        resetClient = new MongoClient(uri);
        await resetClient.connect();
        const collection = resetClient.db(database_name).collection('employees');
        employee = await collection.findOne({ _id: new ObjectId(employeeId) });

        if (!employee) {
            return res.status(404).json({ message: 'Employee account not found.' });
        }
        if (!employee.username) {
            return res.status(400).json({ message: 'This employee does not have a Company App username.' });
        }
        const phoneDigits = String(employee.Phone || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
        if (phoneDigits.length !== 10) {
            return res.status(400).json({ message: 'This employee does not have a valid 10-digit phone number on file.' });
        }

        const resetScript = path.join(__dirname, 'forgetPassword.mjs');
        await new Promise((resolve, reject) => {
            execFile(
                process.execPath,
                [resetScript, employee.username, uri, database_name],
                { windowsHide: true },
                (error, stdout, stderr) => {
                    if (stdout) console.log(stdout.trim());
                    if (stderr) console.error(stderr.trim());
                    if (error) return reject(error);
                    resolve();
                },
            );
        });

        const resetAt = new Date();
        await collection.updateOne(
            { _id: employee._id },
            { $set: {
                loginCredentialsResetAt: resetAt,
                loginCredentialsResetBy: req.adminSession.email,
            } },
        );
        await logOperationToDatabase({
            action: 'reset_login_credentials',
            adminUser: req.adminSession,
            selectedEmployees: [{
                _id: employee._id,
                'First Name': employee['First Name'],
                'Last Name': employee['Last Name'],
                username: employee.username,
            }],
            payloadSummary: { delivery: 'sms', phoneLast4: phoneDigits.slice(-4) },
            status: 'success',
        });

        return res.status(200).json({
            message: `A new temporary password was sent to ${employee['First Name']} ${employee['Last Name']} by SMS.`,
        });
    } catch (error) {
        console.error('Admin credential reset failed:', error.message);
        await logOperationToDatabase({
            action: 'reset_login_credentials',
            adminUser: req.adminSession,
            selectedEmployees: employee ? [{
                _id: employee._id,
                'First Name': employee['First Name'],
                'Last Name': employee['Last Name'],
                username: employee.username,
            }] : [],
            payloadSummary: { delivery: 'sms' },
            status: 'failed',
            errorMessage: error.message,
        }).catch(() => {});
        return res.status(500).json({
            message: 'The temporary password could not be sent. The employee’s existing password was preserved.',
        });
    } finally {
        if (resetClient) await resetClient.close().catch(() => {});
    }
});

const getOperatorDisplayName = (adminUser) => {
    if (!adminUser) return 'unknown';
    if (typeof adminUser === 'string') return adminUser;
    return [adminUser.firstName, adminUser.lastName].filter(Boolean).join(' ') || adminUser.email || 'unknown';
};

const getRecipientCount = (selectedEmployees) => Array.isArray(selectedEmployees) ? selectedEmployees.length : 0;

// Unified operation audit log
const logOperationToDatabase = async ({ action, adminUser, selectedEmployees, payloadSummary, status, errorMessage }) => {
    const localClient = new MongoClient(uri, {
        serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
    });

    try {
        await localClient.connect();
        const db = localClient.db(database_name);
        const collection = db.collection('operation_logs');
        await collection.insertOne({
            action,
            operatorName: getOperatorDisplayName(adminUser),
            operatorEmail: adminUser?.email || null,
            recipientCount: getRecipientCount(selectedEmployees),
            payloadSummary: payloadSummary || {},
            status,
            errorMessage: errorMessage || null,
            timestamp: new Date(),
        });
    } catch (error) {
        console.error('Error saving operation log:', error);
    } finally {
        await localClient.close();
    }
};

app.use('/api/payroll-verification', createPayrollVerificationRouter({
    upload,
    uploadDirectory,
    logOperationToDatabase,
}));

app.use('/api/insurance-breakout', createInsuranceBreakoutRouter({
    upload,
    uploadDirectory,
    logOperationToDatabase,
}));

app.use('/api/commission-roster', createCommissionRosterRouter({
    upload,
    uploadDirectory,
    logOperationToDatabase,
}));
const requireTrainingSession = createRequireTrainingSession(getSessionFromRequest);
const requireHrToolsSession = createRequireHrToolsSession(getSessionFromRequest);
const requireCompensationSession = createRequireCompensationSession(getSessionFromRequest);
const requireExecutiveSession = createRequireExecutiveSession(getSessionFromRequest);
const loginCodeSecret = process.env.ADMIN_SESSION_SECRET || process.env.MONGODB_PASSWORD || 'dev-only-login-secret';
app.use('/api/training-auth', createTrainingAuthRouter({
  uri,
  databaseName: database_name,
  sendEmail,
  setSessionCookie,
  clearSessionCookie,
  getSessionFromRequest,
  codeSecret: loginCodeSecret,
}));
app.use('/api/hr-tools-auth', createTrainingAuthRouter({
  uri,
  databaseName: database_name,
  sendEmail,
  setSessionCookie,
  clearSessionCookie,
  getSessionFromRequest,
  codeSecret: loginCodeSecret,
  isAuthorizedEmail: isAuthorizedHrToolsEmail,
  collectionName: 'hr_tools_login_codes',
  toolName: 'RTUT HR Tools',
  sessionType: 'hr-tools',
}));
app.use('/api/compensation-auth', createTrainingAuthRouter({
  uri,
  databaseName: database_name,
  sendEmail,
  setSessionCookie,
  clearSessionCookie,
  getSessionFromRequest,
  codeSecret: loginCodeSecret,
  isAuthorizedEmail: isAuthorizedCompensationEmail,
  collectionName: 'compensation_login_codes',
  toolName: 'RTUT Compensation Analysis Platform',
  sessionType: 'compensation-analysis',
}));
app.use('/api/executive-auth', createTrainingAuthRouter({
  uri,
  databaseName: database_name,
  sendEmail,
  setSessionCookie,
  clearSessionCookie,
  getSessionFromRequest,
  codeSecret: loginCodeSecret,
  isAuthorizedEmail: isAuthorizedExecutiveEmail,
  collectionName: 'executive_login_codes',
  toolName: 'RTUT C-Suite Executive Intelligence Platform',
  sessionType: 'executive-intelligence',
  sessionMaxAgeMs: 3 * 24 * 60 * 60 * 1000,
}));
app.use('/api/executive', createExecutiveRouter({
  uri,
  databaseName: database_name,
  requireExecutiveSession,
}));
app.get('/api/compensation/overview', requireCompensationSession, (req, res) => {
  res.json({
    ready: true,
    email: req.adminSession.email,
    platform: 'Compensation Analysis Platform',
  });
});
app.get('/api/compensation/gross-pay-analysis', requireCompensationSession, async (req, res) => {
  const client = new MongoClient(uri, { serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true } });
  try {
    await client.connect();
    const db = client.db(database_name);
    const [companyEmployees, employmentChanges] = await Promise.all([
      db.collection('employees').find({}, { projection: { 'First Name': 1, 'Last Name': 1, 'Pay Rate': 1, 'Pay Rate Type': 1, 'Pay Category': 1, 'Pay Rate Updated At': 1 } }).toArray(),
      db.collection('employee_hr_employment_change').find({}, { projection: { employeeId: 1, effectiveDate: 1, requestedTracking: 1, changes: 1, tasks: 1 } }).toArray(),
    ]);
    const { getCompensationGrossPayAnalysis } = require('./compensation/analysis');
    res.json(getCompensationGrossPayAnalysis(companyEmployees, employmentChanges));
  } catch (error) {
    console.error('Unable to load live Compensation Analysis rates:', error);
    res.status(500).json({ error: 'Compensation Analysis could not be loaded.' });
  } finally { await client.close(); }
});
app.post('/api/compensation/internal-base-pay-report.xlsx', requireExecutiveSession, async (req, res) => {
  try {
    const ExcelJS = require('exceljs');
    const groups = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 100) : [];
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Royal Truck and Utility Trailer';
    workbook.created = new Date();

    const styleHeader = (sheet, color = 'FF78350F') => {
      const header = sheet.getRow(1);
      header.height = 27;
      header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
      header.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      sheet.autoFilter = { from: 'A1', to: sheet.getRow(1).lastCell.address };
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      sheet.eachRow((row, rowNumber) => {
        if (rowNumber > 1) row.alignment = { vertical: 'top', wrapText: true };
        row.eachCell(cell => { cell.border = { bottom: { style: 'thin', color: { argb: 'FFFDE68A' } } }; });
      });
    };

    const summary = workbook.addWorksheet('Executive Summary');
    summary.columns = [
      { header: 'Measure', key: 'measure', width: 42 },
      { header: 'Result', key: 'result', width: 24 },
      { header: 'Review Standard', key: 'standard', width: 78 },
    ];
    summary.addRows([
      { measure: 'Report', result: 'Internal Base-Pay Consistency', standard: String(req.body?.generatedFor || '2026 Human Capital & Safety Annual Assessment') },
      { measure: 'Eligible employee records reviewed', result: Number(req.body?.eligibleEmployees) || 0, standard: 'Only job titles with at least 5 employees and valid base-pay data are included.' },
      { measure: 'Employees at or below same-title P10', result: Number(req.body?.bottomEmployees) || 0, standard: 'Primary review population. The report intentionally does not present an aggregate percentage.' },
      { measure: 'Employees below same-title median', result: Number(req.body?.belowMedianEmployees) || 0, standard: 'Distribution context only. The report intentionally does not present an aggregate percentage.' },
      { measure: 'Pay measure', result: 'Base pay', standard: 'Salary: regular annual pay. Hourly: hourly rate. Gross pay, commission, overtime, and bonus are excluded.' },
    ]);
    styleHeader(summary, 'FF451A03');

    const positions = workbook.addWorksheet('Position Review');
    positions.columns = [
      { header: 'Pay Type', key: 'payType', width: 14 },
      { header: 'Job Title', key: 'jobTitle', width: 36 },
      { header: 'Employees Reviewed', key: 'reviewed', width: 20 },
      { header: 'P10 Threshold', key: 'p10', width: 18 },
      { header: 'Employees at / below P10', key: 'bottomCount', width: 24 },
      { header: 'Actual Position Share', key: 'bottomShare', width: 22 },
      { header: 'Median', key: 'median', width: 18 },
      { header: 'Employees Below Median', key: 'belowMedianCount', width: 24 },
      { header: 'Below-Median Share', key: 'belowMedianShare', width: 22 },
    ];

    const detail = workbook.addWorksheet('Employee Detail');
    detail.columns = [
      { header: 'Pay Type', key: 'payType', width: 14 },
      { header: 'Job Title', key: 'jobTitle', width: 36 },
      { header: 'Employee', key: 'employee', width: 30 },
      { header: 'Base Pay', key: 'pay', width: 18 },
      { header: 'P10 Threshold', key: 'p10', width: 18 },
      { header: 'Median', key: 'median', width: 18 },
      { header: 'At / Below P10', key: 'bottom10', width: 18 },
      { header: 'Below Median', key: 'belowMedian', width: 18 },
    ];

    groups.forEach(group => {
      const reviewed = Number(group.reviewed) || 0;
      const bottom = Array.isArray(group.bottomEmployees) ? group.bottomEmployees : [];
      const belowMedian = Array.isArray(group.belowMedianEmployees) ? group.belowMedianEmployees : [];
      positions.addRow({
        payType: String(group.payType || ''), jobTitle: String(group.jobTitle || ''), reviewed,
        p10: Number(group.p10) || 0, bottomCount: bottom.length, bottomShare: reviewed ? bottom.length / reviewed : 0,
        median: Number(group.median) || 0, belowMedianCount: belowMedian.length, belowMedianShare: reviewed ? belowMedian.length / reviewed : 0,
      });
      const bottomNames = new Set(bottom.map(employee => String(employee?.name || '')));
      belowMedian.forEach(employee => detail.addRow({
        payType: String(group.payType || ''), jobTitle: String(group.jobTitle || ''), employee: String(employee?.name || ''),
        pay: Number(employee?.pay) || 0, p10: Number(group.p10) || 0, median: Number(group.median) || 0,
        bottom10: bottomNames.has(String(employee?.name || '')) ? 'Yes' : 'No', belowMedian: 'Yes',
      }));
    });
    [positions, detail].forEach(sheet => {
      styleHeader(sheet);
      ['p10', 'median', 'pay'].forEach(key => { const column = sheet.columns.find(candidate => candidate.key === key); if (column) column.numFmt = '$#,##0.00'; });
      ['bottomShare', 'belowMedianShare'].forEach(key => { const column = sheet.columns.find(candidate => candidate.key === key); if (column) column.numFmt = '0.0%'; });
    });
    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Royal_Internal_Base_Pay_Consistency_Report_${new Date().toISOString().slice(0, 10)}.xlsx"`);
    res.send(Buffer.from(buffer));
  } catch (error) {
    console.error('Unable to create internal base-pay consistency report:', error);
    res.status(500).json({ error: 'The internal base-pay consistency report could not be created.' });
  }
});
app.post('/api/compensation/hourly-employee-report.xlsx', requireCompensationSession, async (req, res) => {
  try {
    const ExcelJS = require('exceljs');
    const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 500) : [];
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Royal Truck and Utility Trailer';
    workbook.created = new Date();
    const sheet = workbook.addWorksheet('Hourly Employee Analysis', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
      { header: 'Employee', key: 'employee', width: 28 },
      { header: 'Job Title', key: 'jobTitle', width: 34 },
      { header: 'Location', key: 'location', width: 20 },
      { header: 'Hourly Rate', key: 'hourlyRate', width: 16 },
      { header: 'Hourly Rate Percentile', key: 'hourlyRatePercentile', width: 24 },
      { header: 'Annual Gross Pay', key: 'annualGrossPay', width: 20 },
      { header: 'Gross Pay Percentile', key: 'grossPayPercentile', width: 22 },
      { header: 'Internal Benchmark', key: 'internalBenchmark', width: 52 },
      { header: 'External Benchmark', key: 'externalBenchmark', width: 38 },
    ];
    rows.forEach((row) => sheet.addRow({
      employee: String(row.employee || ''),
      jobTitle: String(row.jobTitle || ''),
      location: String(row.location || ''),
      hourlyRate: Number.isFinite(Number(row.hourlyRate)) ? Number(row.hourlyRate) : null,
      hourlyRatePercentile: Number.isFinite(Number(row.hourlyRatePercentile)) ? Number(row.hourlyRatePercentile) / 100 : null,
      annualGrossPay: row.annualGrossPay != null && Number.isFinite(Number(row.annualGrossPay)) ? Number(row.annualGrossPay) : null,
      grossPayPercentile: row.grossPayPercentile != null && Number.isFinite(Number(row.grossPayPercentile)) ? Number(row.grossPayPercentile) / 100 : null,
      internalBenchmark: String(row.internalBenchmark || ''),
      externalBenchmark: String(row.externalBenchmark || ''),
    }));
    const header = sheet.getRow(1);
    header.height = 26;
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF164E63' } };
    header.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    sheet.autoFilter = { from: 'A1', to: 'I1' };
    sheet.getColumn('hourlyRate').numFmt = '$0.00';
    sheet.getColumn('annualGrossPay').numFmt = '$#,##0.00';
    sheet.getColumn('hourlyRatePercentile').numFmt = '0%';
    sheet.getColumn('grossPayPercentile').numFmt = '0%';
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber > 1) {
        row.alignment = { vertical: 'top', wrapText: true };
        if (rowNumber % 2 === 0) row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0FDFA' } };
      }
      row.eachCell((cell) => { cell.border = { bottom: { style: 'thin', color: { argb: 'FFD7E5E7' } } }; });
    });
    const payPeriod = req.body?.payPeriod || {};
    sheet.headerFooter.oddFooter = `Gross pay period: ${String(payPeriod.start || '')} - ${String(payPeriod.end || '')}`;
    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Royal_Hourly_Employee_Compensation_Report_${new Date().toISOString().slice(0, 10)}.xlsx"`);
    res.send(Buffer.from(buffer));
  } catch (error) {
    console.error('Unable to create hourly employee compensation report:', error);
    res.status(500).json({ error: 'The hourly employee compensation report could not be created.' });
  }
});
app.use('/api/training', createTrainingRouter({
  uri,
  databaseName: database_name,
  requireTrainingSession,
}));
app.use('/api/work-injury', createWorkInjuryRouter({
  uri,
  databaseName: database_name,
  requireTrainingSession,
}));
app.use('/api/accident-near-miss', createAccidentNearMissRouter({
  uri,
  databaseName: database_name,
  requireTrainingSession,
}));
app.use('/api/hr-platform', createHrPlatformRouter({
  uri,
  databaseName: database_name,
  requireHrToolsSession,
}));

// Function to log errors to the database
const logErrorToDatabase = async (error, context) => {
    const localClient = new MongoClient(uri, {
        serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
    });

    try {
        await localClient.connect();
        const db = localClient.db(database_name);
        const collection = db.collection('error logs');

        const errorLogEntry = {
            error: typeof error === 'string' ? error : (error?.message || String(error)),
            context,
            timestamp: new Date()
        };

        await collection.insertOne(errorLogEntry);
        console.log('Error log saved successfully.');
    } catch (logError) {
        console.error('Error saving error log:', logError);
    } finally {
        await localClient.close();
    }
};

// Define a route to handle the POST request for executing the script
app.post('/call-function-send-notification', requireAdminSession, async (req, res) => {
    const messageContent = req.body.body;
    const subject = req.body.subject;
    const sender = req.body.sender;
    const selectedEmployees = req.body.selectedEmployees;
    const sendEmail = req.body.sendEmail;
    const sendSms = req.body.sendSms;
    const sendApp = req.body.sendApp;
    const adminUser = req.adminSession;

    // Construct the JSON string with proper formatting
    const selectedEmployeesJSON = JSON.stringify(selectedEmployees);
    const messageContentJSON = JSON.stringify({ messageContent });
    const adminUserJSON = JSON.stringify(adminUser);

    // Write the JSON string to a temporary file
    const tempFilePath = path.join(__dirname, 'temp', 'selectedEmployees.json');
    const messageContentFilePath = path.join(__dirname, 'temp', 'messageContent.json');
    const adminUserJSONFilePath = path.join(__dirname, 'temp', 'adminUser.json');

    fs.writeFileSync(tempFilePath, selectedEmployeesJSON);
    fs.writeFileSync(messageContentFilePath, messageContentJSON);
    fs.writeFileSync(adminUserJSONFilePath, adminUserJSON);

    // Execute the script and pass the temporary file path as an argument
    exec(`node ./backend/server/sendNotification.mjs "${messageContentFilePath}" "${subject}" "${sender}" "${tempFilePath}" "${sendApp}" "${sendSms}" "${sendEmail}" "${adminUserJSONFilePath}"`, async (error, stdout, stderr) => {
        if (error) {
            console.error(`Error executing script: ${error.message}`);

            await logErrorToDatabase(error.message, 'sendNotification.mjs');
            await logOperationToDatabase({
                action: 'send_notification',
                adminUser,
                selectedEmployees,
                payloadSummary: { subject, sender, channels: { app: sendApp, sms: sendSms, email: sendEmail } },
                status: 'failed',
                errorMessage: error.message,
            });

            res.status(500).send(`Internal Server Error: ${error.message}`);
            return;
        }

        await logOperationToDatabase({
            action: 'send_notification',
            adminUser,
            selectedEmployees,
            payloadSummary: { subject, sender, channels: { app: sendApp, sms: sendSms, email: sendEmail } },
            status: 'success',
        });
        res.status(200).send('Script executed successfully');
    });
});

app.post('/call-function-send-survey', requireAdminSession, (req, res) => {
    const surveyJson = req.body.surveyJson;
    const selectedEmployees = req.body.selectedEmployees;
    const adminUser = req.adminSession;
    // Construct the JSON string with proper formatting
    const selectedEmployeesJSON = JSON.stringify(selectedEmployees);
    const surveyQuestionsJSON = JSON.stringify(surveyJson);
    const adminUserJSON = JSON.stringify(adminUser);

    const subject = req.body.subject;
    const sender = req.body.sender;

    // Write the JSON string to a temporary file
    const selectedEmployeesFilePath = path.join(__dirname, 'temp', 'selectedEmployees.json');
    fs.writeFileSync(selectedEmployeesFilePath, selectedEmployeesJSON);

    const surveyQuestionsFilePath = path.join(__dirname, 'temp', 'surveyQuestions.json');
    fs.writeFileSync(surveyQuestionsFilePath, surveyQuestionsJSON);

    const adminUserJSONFilePath = path.join(__dirname, 'temp', 'adminUser.json');
    fs.writeFileSync(adminUserJSONFilePath, adminUserJSON);

    // Execute the script and pass the temporary file path as an argument
    exec(`node ./backend/server/sendSurvey.mjs "${subject}" "${sender}" "${surveyQuestionsFilePath}" "${selectedEmployeesFilePath}" "${adminUserJSONFilePath}"`, async (error, stdout, stderr) => {
        if (error) {
            console.error(`Error executing script: ${error.message}`);
            await logOperationToDatabase({
                action: 'send_survey',
                adminUser,
                selectedEmployees,
                payloadSummary: { subject, sender, questionCount: Array.isArray(surveyJson?.elements) ? surveyJson.elements.length : null },
                status: 'failed',
                errorMessage: error.message,
            });
            res.status(500).send(`Internal Server Error: ${error.message}`);
            return;
        }

        await logOperationToDatabase({
            action: 'send_survey',
            adminUser,
            selectedEmployees,
            payloadSummary: { subject, sender, questionCount: Array.isArray(surveyJson?.elements) ? surveyJson.elements.length : null },
            status: 'success',
        });
        res.status(200).send('Script executed successfully');
    });
});

app.post('/call-function-add-employee', requireAdminSession, async (req, res) => {
    const newEmployee = req.body;
    const newEmployeeJSON = JSON.stringify(newEmployee);

    // Write the JSON string to a temporary file
    const tempFilePath = path.join(__dirname, 'temp', 'newEmployee.json');
    fs.writeFileSync(tempFilePath, newEmployeeJSON);

    // Execute the script
    exec(`node ./backend/server/addEmployee.mjs "${tempFilePath}"`, (error, stdout, stderr) => {
        if (error) {
            // Find the relevant error line
            const errorLines = stderr.split('\n');
            const relevantError = errorLines.find(line => line.includes("Error during operation"));

            if (relevantError) {
                // Remove "Error during operation: " text
                const cleanErrorMessage = relevantError.replace("Error during operation: ", "");
                res.status(500).send(cleanErrorMessage);
            } else {
                res.status(500).send(`Internal Server Error: ${error.message}`);
            }
            return;
        }
        res.status(200).send(stdout);
    });
});


app.post('/call-function-delete-employee', requireAdminSession, async (req, res) => {
    const firstName = req.body.firstName;
    const lastName = req.body.lastName;
    const terminationDate = String(req.body.terminationDate || '').trim();
    const terminationType = String(req.body.terminationType || '').trim();
    const newManagerFirstName = String(req.body.newManagerFirstName || '').trim();
    const newManagerLastName = String(req.body.newManagerLastName || '').trim();
    const positionDisposition = String(req.body.positionDisposition || '').trim();
    const positionReplacementEmployeeId = String(req.body.positionReplacementEmployeeId || '').trim();
    const positionReplacementDate = String(req.body.positionReplacementDate || '').trim();

    if (!firstName || !lastName || !/^\d{4}-\d{2}-\d{2}$/.test(terminationDate) || Number.isNaN(Date.parse(`${terminationDate}T00:00:00Z`)) || !['Voluntary', 'Involuntary', 'Deceased', 'Retired'].includes(terminationType)) {
        return res.status(400).send('Employee, a valid Termination Date, and a valid Termination Type are required.');
    }

    // Archive the employee using the administrator-entered effective date.
    execFile(process.execPath, ['./backend/server/deleteEmployee.mjs', String(firstName), String(lastName), terminationDate, terminationType, newManagerFirstName, newManagerLastName, positionDisposition, positionReplacementEmployeeId, positionReplacementDate], (error, stdout, stderr) => {
        if (error) {
            // Find the relevant error line
            const errorLines = stderr.split('\n');
            const relevantError = errorLines.find(line => line.includes("Error during operation"));

            if (relevantError) {
                // Remove "Error during operation: " text
                const cleanErrorMessage = relevantError.replace("Error during operation: ", "");
                res.status(500).send(cleanErrorMessage);
            } else {
                res.status(500).send(`Internal Server Error: ${error.message}`);
            }
            return;
        }
        const resultMatch = stdout.match(/TERMINATION_RESULT:(\{.*\})/);
        res.status(200).json(resultMatch ? JSON.parse(resultMatch[1]) : { success: true, reassignedDirectReports: 0 });
    });
});

app.post('/call-function-import-employees', requireAdminSession, upload.single('file'), (req, res) => {
    if (!req.file) {
        return res.status(400).send('No file uploaded.');
    }

    const tempFilePath = req.file.path;

    exec(`node ./backend/server/importEmployeeData.mjs "${tempFilePath}"`, (error, stdout, stderr) => {
        fs.unlink(tempFilePath, (err) => {
            if (err) console.error(`Failed to delete temp file: ${err.message}`);
        });

        if (error) {
            console.error(`Error executing script: ${error.message}`);
            res.status(500).send(`Internal Server Error: ${error.message}`);
            return;
        }

        const resultMatch = stdout.match(/IMPORT_RESULT:(\{.*\})/);
        if (!resultMatch) {
            console.error('Employee import completed without a result summary.');
            res.status(500).send('Employee import completed without a verifiable result.');
            return;
        }

        res.status(200).json(JSON.parse(resultMatch[1]));
    });
});

app.post('/call-function-delete-notification', requireAdminSession, (req, res) => {
    const transactionId = req.body.transactionId;

    // Execute the script and pass the temporary file path as an argument
    exec(`node ./backend/server/deleteNotification.mjs "${transactionId}"`, (error, stdout, stderr) => {
        if (error) {
            console.error(`Error executing script: ${error.message}`);
            res.status(500).send(`Internal Server Error: ${error.message}`);
            return;
        }

        res.status(200).send('Script executed successfully');
    });
});

app.post('/call-function-activate-app-usage', requireAdminSession, async (req, res) => {
    const users = JSON.stringify(req.body);
    // Write the JSON string to a temporary file
    const tempFilePath = path.join(__dirname, 'temp', 'activateUsers.json');
    fs.writeFileSync(tempFilePath, users);

    // Execute the script and pass the temporary file path as an argument
    exec(`node ./backend/server/activateAppUsage.mjs "${tempFilePath}"`, async (error, stdout, stderr) => {
        if (error) {
            console.error(`Error executing script: ${error.message}`);
            await logOperationToDatabase({
                action: 'activate_app_usage',
                adminUser: req.adminSession,
                selectedEmployees: req.body,
                payloadSummary: { source: 'csv_workflow' },
                status: 'failed',
                errorMessage: error.message,
            });
            res.status(500).send(`Internal Server Error: ${error.message}`);
            return;
        }

        await logOperationToDatabase({
            action: 'activate_app_usage',
            adminUser: req.adminSession,
            selectedEmployees: req.body,
            payloadSummary: { source: 'csv_workflow' },
            status: 'success',
        });
        res.status(200).send('Script executed successfully');
    });
});

app.post('/api/submit-survey', async (req, res) => {
    try {
        // Retrieve the survey result data from the request body
        const { surveyId, answers, timestamp } = req.body;

        // Connect to MongoDB
        await client.connect();
        console.log('Connected to MongoDB');

        // Access the database
        const db = client.db(database_name);
        const collection = db.collection('survey results');

        // Insert the survey data into the MongoDB collection
        await collection.insertOne({ UID: surveyId, answers, timestamp });

        console.log('Survey data inserted successfully');
        res.status(200).send('Survey result received successfully');
    } catch (error) {
        console.error('Error handling survey submission:', error.message);
        res.status(500).send('Internal Server Error');
    } finally {
        // Close the MongoDB connection
        await client.close();
        console.log('Connection to MongoDB closed');
    }
});

// Endpoint to handle user registration
app.post('/api/register_external',
    [
        body('firstName').notEmpty().withMessage('First Name is required'),
        body('lastName').notEmpty().withMessage('Last Name is required'),
        body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters long')
            .matches(/[A-Za-z]/).withMessage('Password must contain at least one letter')
            .matches(/\d/).withMessage('Password must contain at least one number')
            .matches(/[@$!%*#?&]/).withMessage('Password must contain at least one special character'),
    ],
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }
        const { firstName, lastName, password, type, phoneNumber, email } = req.body;
        // Execute the script
        exec(`node ./backend/server/registerExternal.mjs "${firstName}" "${lastName}" "${password}" "${type}" "${phoneNumber}" "${email}"`, (error, stdout, stderr) => {
            if (error) {
                console.error(`Error executing script: ${error.message}`);
                res.status(500).send(`Internal Server Error: ${error.message}`);
                return;
            }
            console.log(stdout);
            if (stdout.includes("Register valid: true")) {
                res.status(200).send("Register successful");
            } else {
                res.status(401).send("Register failed");
            }
        });
    }
);

app.post('/api/submit-feedback', async (req, res) => {
    try {
        // Retrieve the feedback data from the request body
        const { name, feedback } = req.body;

        // Connect to MongoDB
        await client.connect();
        console.log('Connected to MongoDB');

        // Access the database
        const db = client.db(database_name);
        const collection = db.collection('feedback');

        // Insert the feedback data into the MongoDB collection
        await collection.insertOne({ name, feedback, timestamp: new Date() });

        console.log('Feedback data inserted successfully');
        res.status(200).send('Feedback received successfully');
    } catch (error) {
        console.error('Error handling feedback submission:', error.message);
        res.status(500).send('Internal Server Error');
    } finally {
        // Close the MongoDB connection
        await client.close();
        console.log('Connection to MongoDB closed');
    }
});

app.post('/api/fetch-events', async (req, res) => {
    try {
        // Connect to MongoDB
        await client.connect();
        console.log('Connected to MongoDB');
        // Access the database
        const db = client.db(database_name);
        const collection = db.collection('events');
        const data = await collection.find().toArray();
        // Check if data is retrieved
        if (!data || data.length === 0) {
            console.error('No data found in MongoDB collection');
            res.status(404).send('No Data Found');
            return;
        }
        res.json(data);
    } catch (error) {
        console.error('Error handling event fetching:', error.message);
        res.status(500).send('Internal Server Error');
    } finally {
        // Close the MongoDB connection
        await client.close();
        console.log('Connection to MongoDB closed');
    }
});

app.post('/api/register_token', (req, res) => {
    try {
        const { token, user } = req.body;
        console.log('Received token:', token);
        console.log('Received user info:', user);

        const firstName = user.userFirstName;//req.body.firstName;
        const lastName = user.userLastName;//req.body.lastName;

        // Execute the script and pass the temporary file path as an argument
        exec(`node ./backend/server/updateEmployeeToken.mjs "${firstName}" "${lastName}" "${token}"`, (error, stdout, stderr) => {
            if (error) {
                console.error(`Error executing script: ${error.message}`);
                res.status(500).send(`Internal Server Error: ${error.message}`);
                return;
            }

            res.status(200).json({ message: 'Token and user info received successfully' });
        });
    } catch (error) {
        console.error('Error handling password reset:', error.message);
        res.status(500).send('Internal Server Error');
    }
});

app.post('/api/reset-password',
    [
        body('userId').notEmpty().withMessage('User ID is required'),
        body('newPassword')
            .isLength({ min: 8 }).withMessage('Password must be at least 8 characters long')
            .matches(/[A-Za-z]/).withMessage('Password must contain at least one letter')
            .matches(/\d/).withMessage('Password must contain at least one number')
            .matches(/[@$!%*#?&]/).withMessage('Password must contain at least one special character'),
    ],
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }

        const { userId, newPassword } = req.body;
        try {
            // Connect to MongoDB
            await client.connect();
            console.log('Connected to MongoDB');

            // Access the database and collection
            const db = client.db(database_name);
            const collection = db.collection('employees');

            // Find the user
            const user = await collection.findOne({ username: userId });

            // Check if user exists
            if (!user) {
                console.error('No valid login found in MongoDB collection');
                res.status(404).json({ message: 'User not found' });
                return;
            }

            // Update the user's password and set the password reset date
            const updateResult = await collection.updateOne(
                { username: userId },
                { $set: { password: newPassword, passwordResetDate: new Date() } }
            );

            if (updateResult.modifiedCount === 1) {
                res.status(200).json({ message: 'Password reset successful' });
            } else {
                res.status(500).json({ message: 'Failed to update password' });
            }

        } catch (error) {
            console.error('Error handling password reset:', error.message);
            res.status(500).send('Internal Server Error');
        } finally {
            // Close the MongoDB connection
            await client.close();
            console.log('Connection to MongoDB closed');
        }
    }
);

// API endpoint to handle forget-password requests
app.post('/api/forget-password', async (req, res) => {
    const phone = String(req.body?.phone || '');
    let resetClient;
    try {
        let digits = phone.replace(/\D/g, '');
        if (digits.length === 11 && digits.startsWith('1')) {
            digits = digits.slice(1);
        }
        if (digits.length !== 10) {
            return res.status(400).json({
                message: 'Please enter a valid 10-digit phone number.',
            });
        }

        resetClient = new MongoClient(uri);
        await resetClient.connect();
        const db = resetClient.db(database_name);
        const collection = db.collection('employees');

        // Construct regex pattern
        const regexPattern = `.*${digits.split('').join('.*')}.*`;

        // Match user by regex
        const user = await collection.findOne({
            Phone: { $regex: regexPattern }
        });
        console.log(user);

        if (!user) {
            return res.status(404).json({
                message: 'No employee account was found for that phone number. Please contact HR.',
            });
        }

        const userId = user.username;
        const resetScript = path.join(__dirname, 'forgetPassword.mjs');

        await new Promise((resolve, reject) => {
            execFile(
                process.execPath,
                [resetScript, userId, uri, database_name],
                { windowsHide: true },
                (error, stdout, stderr) => {
                    if (stdout) console.log(stdout.trim());
                    if (stderr) console.error(stderr.trim());
                    if (error) return reject(error);
                    resolve();
                },
            );
        });

        return res.status(200).json({
            message: 'A new temporary password has been sent to the phone number on file.',
        });
    } catch (error) {
        console.error('Error handling forget password:', error.message);
        return res.status(500).json({
            message: 'The password could not be reset or delivered. Please contact HR or try again later.',
        });
    } finally {
        if (resetClient) {
            await resetClient.close().catch(() => {});
        }
    }
});

app.post('/api/accept-disclaimer', async (req, res) => {
    async function activateUserIfNeeded(userInfo, accepted, collection) {
        if (userInfo.isActivated !== 'true' && accepted) {
            // Update user to activate account and set activation date
            const registrationDate = new Date();
            await collection.updateOne(
                { username: { $regex: new RegExp(`^${userInfo.username}$`, 'i') } },
                {
                    $set: {
                        isActivated: 'true',
                        activationDate: registrationDate,
                        'App Registration Date': registrationDate
                    }
                }
            );
        }
    }

    async function logDisclaimerAcceptance(userInfo, accepted, appVersion, deviceInfo, db) {
        // Log acceptance details in a separate collection
        const acceptanceRecord = {
            username: userInfo.username,
            accepted,
            appVersion,
            deviceInfo,
            timestamp: new Date()
        };
        const logCollection = db.collection('disclaimer acceptances');
        await logCollection.insertOne(acceptanceRecord);
    }

    try {
        const { accepted, username, appVersion, deviceInfo } = req.body;

        if (!accepted || !username) {
            return res.status(400).send('Missing required fields');
        }

        // Connect to MongoDB
        await client.connect();
        console.log('Connected to MongoDB');

        // Access the database and collection
        const db = client.db(database_name);
        const collection = db.collection('employees');

        // Fetch the user from the database
        const user = await collection.findOne({
            username: { $regex: new RegExp(`^${username}$`, 'i') }
        });

        if (!user) {
            console.error('User not found in MongoDB collection');
            return res.status(404).send('User not found');
        }

        // Activate user if needed
        await activateUserIfNeeded(user, accepted, collection);

        // Log the disclaimer acceptance to a separate collection
        await logDisclaimerAcceptance(user, accepted, appVersion, deviceInfo, db);

        res.status(200).send('Disclaimer Accepted and Logged!');
    } catch (error) {
        console.error('Error handling disclaimer acceptance:', error.message);
        res.status(500).send('Internal Server Error');
    } finally {
        // Ensure the MongoDB connection is closed
        await client.close();
        console.log('Connection to MongoDB closed');
    }
});

app.post('/api/authentication', async (req, res) => {
    try {
        let { userName, password } = req.body;
        userName = userName.trim();

        // Connect to MongoDB
        await client.connect();
        console.log('Connected to MongoDB');

        // Access the database
        const db = client.db(database_name);
        const collection = db.collection('employees');

        const user = await collection.find({
            username: { $regex: new RegExp(`^${userName}$`, 'i') },
            password: password
        }).toArray();

        if (!user || user.length === 0) {
            console.error('No valid login found in MongoDB collection');
            res.status(404).send('Validation failed');
            return;
        }

        // Extract the user object
        const userInfo = user[0];

        res.json([userInfo]);  // Respond with the user info array
    } catch (error) {
        console.error('Error handling validation:', error.message);
        res.status(500).send('Internal Server Error');
    } finally {
        // Close the MongoDB connection
        await client.close();
        console.log('Connection to MongoDB closed');
    }
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, environment: policy.environment, node: process.version, revision: process.env.SOURCE_COMMIT || process.env.HEROKU_BUILD_COMMIT || 'local', time: new Date().toISOString(), dataReconciliation: 'annual-tree-framework-unified-2026-12-14' })
})

// ======= 每日定时任务（07:05 ET；可改 .env DIGEST_CRON） =======
if (policy.scheduledJobs) cron.schedule(process.env.DIGEST_CRON || '5 7 * * *', async () => {
  await runDailyDigest(); // 默认汇总“昨日（美东）”
}, { timezone: process.env.TIMEZONE || 'America/Detroit' });

if (policy.scheduledJobs) cron.schedule('5 0 * * *', async () => {
  const effectiveChangeClient = new MongoClient(uri, { serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true } });
  try {
    await effectiveChangeClient.connect();
    const { applyDueEmployeeChanges } = await import('./effectiveEmployeeChanges.mjs');
    const summary = await applyDueEmployeeChanges(effectiveChangeClient.db(database_name));
    if (summary.applied) console.log('Applied effective-dated employee changes:', summary);
  } catch (error) {
    console.error('Unable to apply effective-dated employee changes:', error);
  } finally {
    await effectiveChangeClient.close();
  }
}, { timezone: process.env.TIMEZONE || 'America/Detroit' });

// ======= 手动触发接口：/admin/digest?date=YYYY-MM-DD =======
function apiKeyGuard(req, res, next) {
  const key = req.headers['x-api-key'];
  if (!process.env.ADMIN_API_KEY || key === process.env.ADMIN_API_KEY) return next();
  return res.status(401).json({ ok: false, error: 'unauthorized' });
}

app.post('/admin/digest', apiKeyGuard, async (req, res) => {
  try {
    const dateET = (req.query.date || '').trim(); // 传空=默认昨日
    const result = await runDailyDigest(dateET || undefined);
    res.json(result);
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e) });
  }
});

const oldDir = path.join(__dirname, '../client/build');
app.use(express.static(oldDir, { index: false }));
const newDir = path.join(__dirname, '../../admin-web/dist');
app.use('/admin', express.static(newDir));
app.use('/hr-tools', express.static(newDir, { index: false }));
app.use('/app-console', express.static(oldDir, { index: false }));

app.get('/admin/{*splat}', (req, res) => {
  res.sendFile(path.join(newDir, 'index.html'));
});

app.get('/hr-tools/executive-intelligence/annual-assessment/2026/workforce-stability', (req, res) => {
  res.sendFile(path.join(newDir, 'index.html'));
});

app.get('/hr-tools/executive-intelligence/annual-assessment/2026/talent-readiness', (req, res) => {
  res.sendFile(path.join(newDir, 'index.html'));
});

app.get('/hr-tools/executive-intelligence/annual-assessment/2026/safety-performance', (req, res) => {
  res.sendFile(path.join(newDir, 'index.html'));
});

app.get('/hr-tools/executive-intelligence/annual-assessment/2026/pay-workforce-structure', (req, res) => {
  res.sendFile(path.join(__dirname, '../../admin-web/dist/index.html'));
});

app.get('/hr-tools/executive-intelligence/annual-assessment/2026/operational-efficiency', (req, res) => {
  res.sendFile(path.join(newDir, 'index.html'));
});

app.get(['/hr-tools', '/hr-tools/executive-intelligence', '/hr-tools/executive-intelligence/annual-assessment/2026', '/hr-tools/payroll-verification', '/hr-tools/insurance-breakout', '/hr-tools/commission-roster', '/hr-tools/compensation-analysis', '/hr-tools/compensation-analysis/hourly', '/hr-tools/compensation-analysis/hourly/individual', '/hr-tools/compensation-analysis/hourly/employees/:employeeId', '/hr-tools/compensation-analysis/salary', '/hr-tools/compensation-analysis/salary/individual', '/hr-tools/compensation-analysis/salary/employees/:employeeId', '/hr-tools/training', '/hr-tools/work-related-injury', '/hr-tools/work-related-injury/cases/:caseId', '/hr-tools/hr-platform', '/hr-tools/hr-platform/new-hire', '/hr-tools/hr-platform/termination', '/hr-tools/hr-platform/employment-change', '/hr-tools/hr-platform/medical-leave'], (req, res) => {
  res.sendFile(path.join(newDir, 'index.html'));
});

app.get(['/app-console', '/app-console/{*splat}'], (req, res) => {
  const session = getSessionFromRequest(req);
  if (!session) return res.redirect('/admin');
  res.sendFile(path.join(oldDir, 'index.html'));
});

app.get('/', (req, res) => {
  res.redirect('/admin');
});

app.get(/^\/(?!api|admin|hr-tools).*/, (req, res) => {
  res.redirect('/admin');
});

// Start the server
const server = app.listen(Number(process.env.PORT || port), process.env.HOST || '0.0.0.0', () => {
    console.log(`Server is running on port ${server.address().port}`);
    if (!policy.startupReconciliation) return;
    reconcileHistoricalAppRegistrationDates();
    reconcileHistoricalTerminationTypes();
    (async () => {
      const reconciliationClient = new MongoClient(uri, { serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true } });
      try {
        await reconciliationClient.connect();
        const reconciliationDb = reconciliationClient.db(database_name);
        const summary = await ensureNovemberSalaryEmploymentChanges(reconciliationDb);
        console.log('November 1 salary Employment Change reconciliation complete:', summary);
        const { backfillEmploymentHistory } = await import('./employmentCycles.mjs');
        const employmentHistorySummary = await backfillEmploymentHistory(reconciliationDb);
        console.log('Employment-cycle and termination-event reconciliation complete:', employmentHistorySummary);
        const { applyDueEmployeeChanges } = await import('./effectiveEmployeeChanges.mjs');
        const effectiveChangeSummary = await applyDueEmployeeChanges(reconciliationDb);
        console.log('Effective-dated employee change reconciliation complete:', effectiveChangeSummary);
      } catch (error) {
        console.error('Unable to reconcile November 1 salary Employment Change records:', error);
      } finally {
        await reconciliationClient.close();
      }
    })();
});
