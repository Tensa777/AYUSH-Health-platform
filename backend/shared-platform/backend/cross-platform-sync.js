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
