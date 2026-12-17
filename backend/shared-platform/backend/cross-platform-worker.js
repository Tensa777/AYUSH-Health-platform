'use strict';

const { getActiveConsent } = require('./cross-platform-consent');
const sync = require('./cross-platform-sync');
const globalConsent = require('./cross-platform-global-consent');

async function requireGlobalConsent(client, event) {
    const testPatient = process.env.CROSS_PLATFORM_TEST_PATIENT_ID;

    if (!testPatient || event.patient_id !== testPatient) {
        throw new Error('Patient outside synchronization pilot');
    }

    const result = await client.query(
        `SELECT granted, consent_id, notice_version
         FROM cross_platform.patient_consent
         WHERE patient_id = $1
         FOR UPDATE`,
        [event.patient_id]
    );

    const consent = result.rows[0];

    if (!consent ||
        consent.granted !== true ||
        consent.notice_version !== 'v1' ||
        consent.consent_id !== event.consent_id) {
        throw new Error('Global consent denied');
    }
}


const MAX_ATTEMPTS = 20;
const BATCH_SIZE = 10;

function validateEvent(db, event) {
    const consent = getActiveConsent(db, event.patient_id);

    if (!consent || consent.consent_id !== event.consent_id) {
        return null;
    }

    const patient = db.prepare(`
        SELECT patient_id, mobile_number, mobile_verified, health_id
        FROM patients
        WHERE patient_id = ?
        AND account_status IN ('Active', 'Contact Verified')
    `).get(event.patient_id);

    if (!patient || Number(patient.mobile_verified) !== 1) {
        return null;
    }

    if (!sync.SERVICES.has(event.service_name)) {
        return null;
    }

    return patient;
}

function retryDelay(attempts) {
    return Math.min(3600000, 5000 * Math.pow(2, attempts));
}

module.exports = {
    MAX_ATTEMPTS,
    BATCH_SIZE,
    validateEvent,
    retryDelay
};

async function processEvent(db, event) {
    const patient = validateEvent(db, event);

    if (!patient) {
        return { status: 'cancelled' };
    }

    await sync.transaction(async client => {
        await requireGlobalConsent(client, event);

        await sync.saveHealthIdentity(client, {
                        patientId: patient.patient_id,
                        mobile: patient.mobile_number,
                        mobileVerified: true,
                        healthId: patient.health_id
                    });

        await sync.linkServiceAccount(client, {
            patientId: event.patient_id,
            serviceName: event.service_name,
            serviceAccountId: event.service_account_id
        });

        await sync.recordLogin(client, {
            eventId: event.event_id,
            patientId: event.patient_id,
            serviceName: event.service_name,
            loginAt: event.login_at,
            authMethod: event.auth_method
        });

        if (!validateEvent(db, event)) {
            throw new Error('Consent or patient eligibility changed');
        }
    });

    return { status: 'synced' };
}

module.exports.processEvent = processEvent;

let processing = false;

async function processPending(db) {
    if (processing) return;

    processing = true;

    try {
        const events = db.prepare(`
            SELECT *
            FROM cross_platform_login_outbox
            WHERE status = 'pending'
          AND patient_id = '${(process.env.CROSS_PLATFORM_TEST_PATIENT_ID || '').replace(/[^a-fA-F0-9-]/g, '')}'
            AND next_retry_at <= ?
            AND attempts < ?
            ORDER BY login_at ASC
            LIMIT ?
        `).all(new Date().toISOString(), MAX_ATTEMPTS, BATCH_SIZE);

        for (const event of events) {
            try {
                const result = await processEvent(db, event);

                db.prepare(`
                    UPDATE cross_platform_login_outbox
                    SET status = ?, synced_at = ?, last_error = NULL
                    WHERE event_id = ? AND status = 'pending'
                `).run(
                    result.status,
                    result.status === 'synced'
                        ? new Date().toISOString() : null,
                    event.event_id
                );

            } catch (error) {
                const attempts = event.attempts + 1;
                const nextRetry = new Date(
                    Date.now() + retryDelay(attempts)
                ).toISOString();

                db.prepare(`
                    UPDATE cross_platform_login_outbox
                    SET attempts = ?, next_retry_at = ?,
                        status = ?, last_error = ?
                    WHERE event_id = ? AND status = 'pending'
                `).run(
                    attempts,
                    nextRetry,
                    attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
                    'Synchronization failed',
                    event.event_id
                );
            }
        }
    } finally {
        processing = false;
    }
}

module.exports.processPending = processPending;

let processingRecords = false;

async function processPendingRecords(db) {
    if (processingRecords) return;
    processingRecords = true;

    try {
        const rows = db.prepare(`
            SELECT * FROM cross_platform_record_outbox
            WHERE status = 'pending'
          AND patient_id = '${(process.env.CROSS_PLATFORM_TEST_PATIENT_ID || '').replace(/[^a-fA-F0-9-]/g, '')}'
            AND next_retry_at <= ?
            AND attempts < ?
            ORDER BY recorded_at
            LIMIT ?
        `).all(new Date().toISOString(), MAX_ATTEMPTS, BATCH_SIZE);

        for (const event of rows) {
            try {
                const patient = validateEvent(db, event);

                if (!patient) {
                    db.prepare(`
                        UPDATE cross_platform_record_outbox
                        SET status = 'cancelled'
                        WHERE event_id = ? AND status = 'pending'
                    `).run(event.event_id);
                    continue;
                }

                await sync.transaction(async client => {
        await requireGlobalConsent(client, event);

                    await sync.saveHealthIdentity(client, {
                        patientId: patient.patient_id,
                        mobile: patient.mobile_number,
                        mobileVerified: true,
                        healthId: patient.health_id
                    });

                    await sync.linkServiceAccount(client, {
                        patientId: event.patient_id,
                        serviceName: event.service_name,
                        serviceAccountId: event.patient_id
                    });

                    await sync.saveLongitudinalRecord(client, {
                        eventId: event.event_id,
                        patientId: event.patient_id,
                        serviceName: event.service_name,
                        sourceRecordId: event.source_record_id,
                        recordType: event.record_type,
                        recordedAt: event.recorded_at
                    });

                    if (!validateEvent(db, event)) {
                        throw new Error('Consent changed');
                    }
                });

                db.prepare(`
                    UPDATE cross_platform_record_outbox
                    SET status = 'synced'
                    WHERE event_id = ? AND status = 'pending'
                `).run(event.event_id);

            } catch (error) {
                const attempts = event.attempts + 1;

                db.prepare(`
                    UPDATE cross_platform_record_outbox
                    SET attempts = ?, next_retry_at = ?, status = ?
                    WHERE event_id = ? AND status = 'pending'
                `).run(
                    attempts,
                    new Date(Date.now() + retryDelay(attempts)).toISOString(),
                    attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
                    event.event_id
                );
            }
        }
    } finally {
        processingRecords = false;
    }
}

module.exports.processPendingRecords = processPendingRecords;
