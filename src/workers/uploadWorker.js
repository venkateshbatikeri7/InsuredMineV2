const { workerData, parentPort } = require('worker_threads');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const mongoose = require('mongoose');
const csvParser = require('csv-parser');
const XLSX = require('xlsx');

const Agent = require('../models/Agent');
const User = require('../models/User');
const Account = require('../models/Account');
const LOB = require('../models/LOB');
const Carrier = require('../models/Carrier');
const Policy = require('../models/Policy');

const BATCH_SIZE = 1000;

function toTrimmedString(val) {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function toNullableString(val) {
  const s = toTrimmedString(val);
  return s === '' ? null : s;
}

function toNullableNumber(val) {
  const s = toTrimmedString(val);
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function toNullableBoolean(val) {
  if (typeof val === 'boolean') return val;
  const s = toTrimmedString(val).toLowerCase();
  if (s === '') return null;
  if (s === 'true' || s === '1' || s === 'yes') return true;
  if (s === 'false' || s === '0' || s === 'no') return false;
  return null;
}

function parseDate(val) {
  if (!val) return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val;
  const s = toTrimmedString(val);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Maps all 28 columns from the assessment CSV/XLSX cleanly (handles BOM/casing/spacing safely)
function normalizeRow(raw) {
  const flat = {};
  for (const [k, v] of Object.entries(raw)) {
    const cleanKey = k
      .replace(/^\uFEFF/, '')
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, '');
    flat[cleanKey] = v;
  }

  return {
    // 1. Agent
    agentName: toTrimmedString(flat.agent || flat.agentname),

    // 2. User
    firstName: toTrimmedString(flat.firstname || flat.name),
    dob: parseDate(flat.dob || flat.dateofbirth),
    address: toTrimmedString(flat.address),
    city: toTrimmedString(flat.city),
    phoneNumber: toTrimmedString(flat.phone || flat.phonenumber),
    state: toTrimmedString(flat.state),
    zipCode: toTrimmedString(flat.zip || flat.zipcode),
    email: toTrimmedString(flat.email).toLowerCase(),
    gender: toTrimmedString(flat.gender),
    userType: toTrimmedString(flat.usertype),

    // 3. User's Account
    accountName: toTrimmedString(flat.accountname || flat.account),
    accountType: toTrimmedString(flat.accounttype),

    // 4. Policy Category (LOB)
    categoryName: toTrimmedString(flat.categoryname || flat.policycategory || flat.lob),

    // 5. Policy Carrier
    companyName: toTrimmedString(flat.companyname || flat.policycarrier || flat.carrier),

    // 6. Policy Info (+ optional sheet fields)
    policyNumber: toTrimmedString(flat.policynumber),
    policyStartDate: parseDate(flat.policystartdate || flat.startdate),
    policyEndDate: parseDate(flat.policyenddate || flat.enddate),
    policyMode: toNullableNumber(flat.policymode),
    policyType: toTrimmedString(flat.policytype),
    premiumAmount: toNullableNumber(flat.premiumamount),
    premiumAmountWritten: toNullableNumber(flat.premiumamountwritten),
    producer: toTrimmedString(flat.producer),
    csr: toTrimmedString(flat.csr),
    primary: toNullableString(flat.primary),
    applicantId: toNullableString(flat.applicantid),
    agencyId: toNullableString(flat.agencyid),
    hasActiveClientPolicy: toNullableBoolean(flat.hasactiveclientpolicy),
  };
}

function readCsvStream(filePath) {
  return new Promise((resolve, reject) => {
    const rows = [];
    fs.createReadStream(filePath)
      .pipe(csvParser())
      .on('data', (row) => rows.push(row))
      .on('end', () => resolve(rows))
      .on('error', reject);
  });
}

async function parseFileRows(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.csv') {
    return readCsvStream(filePath);
  }
  const workbook = XLSX.readFile(filePath, { cellDates: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  return XLSX.utils.sheet_to_json(sheet, { defval: '' });
}

async function bulkWriteInChunks(Model, ops) {
  for (let i = 0; i < ops.length; i += BATCH_SIZE) {
    const chunk = ops.slice(i, i + BATCH_SIZE);
    if (chunk.length > 0) {
      await Model.bulkWrite(chunk, { ordered: false });
    }
  }
}

async function runIngestion() {
  const { filePath, mongoUri } = workerData;
  const startedAt = Date.now();

  try {
    await mongoose.connect(mongoUri, { maxPoolSize: 5 });

    const rawRows = await parseFileRows(filePath);

    const validRows = [];
    let skippedRows = 0;

    const agentSet = new Set();
    const lobSet = new Set();
    const carrierSet = new Set();
    const userMap = new Map();

    for (const raw of rawRows) {
      const row = normalizeRow(raw);
      if (!row.firstName || !row.policyNumber || !row.categoryName || !row.companyName) {
        skippedRows += 1;
        continue;
      }

      // Composite key (firstName + email) preserves distinct users who share an email address
      const userKey = `${row.firstName}|${row.email}`;
      row._userKey = userKey;
      validRows.push(row);

      if (row.agentName) agentSet.add(row.agentName);
      lobSet.add(row.categoryName);
      carrierSet.add(row.companyName);

      if (!userMap.has(userKey)) {
        userMap.set(userKey, {
          firstName: row.firstName,
          dob: row.dob,
          address: row.address,
          city: row.city,
          phoneNumber: row.phoneNumber,
          state: row.state,
          zipCode: row.zipCode,
          email: row.email,
          gender: row.gender,
          userType: row.userType,
        });
      }
    }

    // Step 1: Bulk upsert independent collections in parallel
    const agentOps = [...agentSet].map((agentName) => ({
      updateOne: {
        filter: { agentName },
        update: { $setOnInsert: { agentName } },
        upsert: true,
      },
    }));

    const lobOps = [...lobSet].map((categoryName) => ({
      updateOne: {
        filter: { categoryName },
        update: { $setOnInsert: { categoryName } },
        upsert: true,
      },
    }));

    const carrierOps = [...carrierSet].map((companyName) => ({
      updateOne: {
        filter: { companyName },
        update: { $setOnInsert: { companyName } },
        upsert: true,
      },
    }));

    const userOps = [...userMap.values()].map((u) => ({
      updateOne: {
        filter: { firstName: u.firstName, email: u.email },
        update: { $set: u },
        upsert: true,
      },
    }));

    await Promise.all([
      bulkWriteInChunks(Agent, agentOps),
      bulkWriteInChunks(LOB, lobOps),
      bulkWriteInChunks(Carrier, carrierOps),
      bulkWriteInChunks(User, userOps),
    ]);

    // Step 2: Hydrate ObjectId lookup maps in batch queries
    const uniqueFirstNames = [...new Set([...userMap.values()].map((u) => u.firstName))];

    const [agentDocs, lobDocs, carrierDocs, userDocs] = await Promise.all([
      agentSet.size > 0
        ? Agent.find({ agentName: { $in: [...agentSet] } }).select('_id agentName').lean()
        : [],
      lobSet.size > 0
        ? LOB.find({ categoryName: { $in: [...lobSet] } }).select('_id categoryName').lean()
        : [],
      carrierSet.size > 0
        ? Carrier.find({ companyName: { $in: [...carrierSet] } }).select('_id companyName').lean()
        : [],
      uniqueFirstNames.length > 0
        ? User.find({ firstName: { $in: uniqueFirstNames } }).select('_id firstName email').lean()
        : [],
    ]);

    const agentIdMap = new Map(agentDocs.map((d) => [d.agentName, d._id]));
    const lobIdMap = new Map(lobDocs.map((d) => [d.categoryName, d._id]));
    const carrierIdMap = new Map(carrierDocs.map((d) => [d.companyName, d._id]));
    const userIdMap = new Map(userDocs.map((d) => [`${d.firstName}|${d.email}`, d._id]));

    // Step 3: Bulk upsert User Accounts (compound key: accountName + userId)
    const accountPairMap = new Map();
    for (const row of validRows) {
      const userId = userIdMap.get(row._userKey);
      if (row.accountName && userId) {
        const key = `${row.accountName}|${userId.toString()}`;
        if (!accountPairMap.has(key)) {
          accountPairMap.set(key, {
            accountName: row.accountName,
            accountType: row.accountType,
            userId,
          });
        }
      }
    }

    const accountOps = [...accountPairMap.values()].map(({ accountName, accountType, userId }) => ({
      updateOne: {
        filter: { accountName, userId },
        update: { $set: { accountName, accountType, userId } },
        upsert: true,
      },
    }));

    await bulkWriteInChunks(Account, accountOps);

    const uniqueUserIds = [...new Set([...userIdMap.values()])];
    const accountDocs =
      accountPairMap.size > 0
        ? await Account.find({ userId: { $in: uniqueUserIds } })
            .select('_id accountName userId')
            .lean()
        : [];
    const accountIdMap = new Map(
      accountDocs.map((d) => [`${d.accountName}|${d.userId.toString()}`, d._id])
    );

    // Step 4: Deduplicate by policyNumber and bulk upsert Policies
    const policyMap = new Map();
    for (const row of validRows) {
      const userId = userIdMap.get(row._userKey);
      const policyCategoryId = lobIdMap.get(row.categoryName);
      const companyId = carrierIdMap.get(row.companyName);
      if (!userId || !policyCategoryId || !companyId) continue;

      const agentId = row.agentName ? agentIdMap.get(row.agentName) || null : null;
      const accountId = row.accountName
        ? accountIdMap.get(`${row.accountName}|${userId.toString()}`) || null
        : null;

      policyMap.set(row.policyNumber, {
        policyNumber: row.policyNumber,
        policyStartDate: row.policyStartDate,
        policyEndDate: row.policyEndDate,
        policyCategoryId,
        companyId,
        userId,
        agentId,
        accountId,
        policyMode: row.policyMode,
        policyType: row.policyType,
        premiumAmount: row.premiumAmount,
        premiumAmountWritten: row.premiumAmountWritten,
        producer: row.producer,
        csr: row.csr,
        primary: row.primary,
        applicantId: row.applicantId,
        agencyId: row.agencyId,
        hasActiveClientPolicy: row.hasActiveClientPolicy,
      });
    }

    const policyOps = [...policyMap.values()].map((policyDoc) => ({
      updateOne: {
        filter: { policyNumber: policyDoc.policyNumber },
        update: { $set: policyDoc },
        upsert: true,
      },
    }));

    await bulkWriteInChunks(Policy, policyOps);

    parentPort.postMessage({
      success: true,
      summary: {
        totalRows: rawRows.length,
        processedRows: policyOps.length,
        skippedRows,
        collectionsUpserted: {
          agents: agentSet.size,
          users: userMap.size,
          accounts: accountPairMap.size,
          lobs: lobSet.size,
          carriers: carrierSet.size,
          policies: policyOps.length,
        },
        durationMs: Date.now() - startedAt,
      },
    });
  } catch (err) {
    parentPort.postMessage({ success: false, error: err.message });
  } finally {
    await fsp.unlink(filePath).catch(() => {});
    await mongoose.disconnect().catch(() => {});
  }
}

runIngestion();
