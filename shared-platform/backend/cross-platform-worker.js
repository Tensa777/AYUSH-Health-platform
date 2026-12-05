'use strict';

const { getActiveConsent } = require('./cross-platform-consent');
const sync = require('./cross-platform-sync');

const MAX_ATTEMPTS = 20;
const BATCH_SIZE = 10;

function validateEvent(db, event) {
    const consent = getActiveConsent(db, event.patient_id);

    if (!consent || consent.consent_id !== event.consent_id) {
        return null;
    }

    const patient = db.prepare(`
        SELECT patient_id, mobile_number, mobile_verified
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
        await sync.savePatientIdentity(client, {
            patientId: patient.patient_id,
            mobile: patient.mobile_number,
            mobileVerified: true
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
