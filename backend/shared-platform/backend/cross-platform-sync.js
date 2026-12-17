'use strict';

const { getPool } = require('./cross-platform-db');

const SERVICES = new Set([
    'ayurveda', 'yoga', 'siddha', 'unani'
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeMobile(value) {
    const mobile = String(value || '').replace(/[\s-]/g, '');

    if (/^[6-9]\d{9}$/.test(mobile)) {
        return '+91' + mobile;
    }

    if (/^\+91[6-9]\d{9}$/.test(mobile)) {
        return mobile;
    }

    throw new Error('Invalid mobile number');
}

async function transaction(handler) {
    const client = await getPool().connect();

    try {
        await client.query('BEGIN');
        const result = await handler(client);
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

module.exports = {
    SERVICES,
    UUID,
    normalizeMobile,
    transaction
};

async function savePatientIdentity(client, patient) {
    if (!UUID.test(patient.patientId)) {
        throw new Error('Invalid patient UUID');
    }

    if (patient.mobileVerified !== true) {
        throw new Error('Mobile verification required');
    }

    const mobile = normalizeMobile(patient.mobile);

    const result = await client.query(
        `INSERT INTO cross_platform.patient_identity
         (patient_id, mobile_number, mobile_verified)
         VALUES ($1, $2, TRUE)
         ON CONFLICT (patient_id) DO UPDATE
         SET updated_at = NOW()
         WHERE patient_identity.mobile_number = EXCLUDED.mobile_number
         RETURNING patient_id`,
        [patient.patientId, mobile]
    );

    if (result.rowCount !== 1) {
        throw new Error('Patient identity conflict');
    }

    return result.rows[0].patient_id;
}

module.exports.savePatientIdentity = savePatientIdentity;

async function saveHealthIdentity(client, patient) {
    if (!/^91-\d{4}-\d{4}-\d{4}$/.test(patient.healthId)) {
        throw new Error('Invalid Health ID');
    }

    const patientId = await savePatientIdentity(client, patient);

    const result = await client.query(
        `UPDATE cross_platform.patient_identity
         SET health_id = $2, updated_at = NOW()
         WHERE patient_id = $1
         AND (health_id IS NULL OR health_id = $2)
         RETURNING patient_id`,
        [patientId, patient.healthId]
    );

    if (result.rowCount !== 1) {
        throw new Error('Health ID conflict');
    }

    await linkServiceAccount(client, {
        patientId,
        serviceName: 'ayurveda',
        serviceAccountId: patient.patientId
    });

    return patientId;
}

module.exports.saveHealthIdentity = saveHealthIdentity;


async function linkServiceAccount(client, account) {
    if (!UUID.test(account.patientId)) {
        throw new Error('Invalid patient UUID');
    }

    if (!SERVICES.has(account.serviceName)) {
        throw new Error('Unsupported AYUSH service');
    }

    const accountId = String(account.serviceAccountId || '').trim();

    if (!accountId || accountId.length > 255) {
        throw new Error('Invalid service account ID');
    }

    await client.query(
        `INSERT INTO cross_platform.service_accounts
         (patient_id, service_name, service_account_id)
         VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING`,
        [account.patientId, account.serviceName, accountId]
    );

    const result = await client.query(
        `SELECT mapping_id
         FROM cross_platform.service_accounts
         WHERE patient_id = $1
         AND service_name = $2
         AND service_account_id = $3`,
        [account.patientId, account.serviceName, accountId]
    );

    if (result.rowCount !== 1) {
        throw new Error('Service account mapping conflict');
    }

    return result.rows[0].mapping_id;
}

module.exports.linkServiceAccount = linkServiceAccount;

async function recordLogin(client, login) {
    if (!UUID.test(login.patientId) || !UUID.test(login.eventId)) {
        throw new Error('Invalid UUID');
    }

    if (!SERVICES.has(login.serviceName)) {
        throw new Error('Unsupported AYUSH service');
    }

    const loginAt = new Date(login.loginAt);

    if (!Number.isFinite(loginAt.getTime())) {
        throw new Error('Invalid login timestamp');
    }

    const result = await client.query(
        `INSERT INTO cross_platform.login_history
         (event_id, patient_id, service_name, login_at, auth_method)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (event_id) DO NOTHING
         RETURNING login_id`,
        [
            login.eventId,
            login.patientId,
            login.serviceName,
            loginAt.toISOString(),
            login.authMethod || null
        ]
    );

    return {
        recorded: result.rowCount === 1
    };
}

module.exports.recordLogin = recordLogin;

async function saveLongitudinalRecord(client, record) {
    if (!UUID.test(record.eventId) || !UUID.test(record.patientId)) {
        throw new Error('Invalid UUID');
    }

    if (!SERVICES.has(record.serviceName)) {
        throw new Error('Unsupported AYUSH service');
    }

    const result = await client.query(
        `INSERT INTO cross_platform.longitudinal_records
         (event_id, patient_id, service_name,
          source_record_id, record_type, recorded_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT DO NOTHING
         RETURNING longitudinal_id`,
        [
            record.eventId,
            record.patientId,
            record.serviceName,
            record.sourceRecordId,
            record.recordType,
            record.recordedAt
        ]
    );

    if (result.rowCount === 0) {
        const existing = await client.query(
            `SELECT longitudinal_id
             FROM cross_platform.longitudinal_records
             WHERE event_id = $1
             AND patient_id = $2
             AND service_name = $3
             AND source_record_id = $4
             AND record_type = $5
             AND recorded_at = $6`,
            [
                record.eventId,
                record.patientId,
                record.serviceName,
                record.sourceRecordId,
                record.recordType,
                record.recordedAt
            ]
        );

        if (existing.rowCount !== 1) {
            throw new Error('Longitudinal record conflict');
        }
    }

    return { inserted: result.rowCount === 1 };
}

module.exports.saveLongitudinalRecord = saveLongitudinalRecord;
