'use strict';

const crypto = require('node:crypto');

const TTL = 300000;
const HEX = /^[a-f0-9]{64}$/;

function init(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS cross_platform_handoffs (
            request_id TEXT PRIMARY KEY,
            service_name TEXT NOT NULL,
            mobile_number TEXT NOT NULL,
            challenge TEXT NOT NULL,
            patient_id TEXT,
            consent_id TEXT,
            approved_at INTEGER,
            consumed_at INTEGER,
            expires_at INTEGER NOT NULL
        )
    `);
}

function create(db, mobile, challenge) {
    if (!/^[6-9]\d{9}$/.test(mobile) ||
        !HEX.test(challenge)) {
        throw new Error('INVALID_REQUEST');
    }

    init(db);

    const requestId = crypto.randomBytes(32).toString('hex');

    db.prepare(`
        INSERT INTO cross_platform_handoffs
        (request_id, service_name, mobile_number,
         challenge, expires_at)
        VALUES (?, 'yoga', ?, ?, ?)
    `).run(requestId, mobile, challenge, Date.now() + TTL);

    return { requestId, expiresIn: 300 };
}

function approve(db, requestId, patient, consentId) {
    if (!HEX.test(requestId) ||
        !patient ||
        (!(process.env.CROSS_PLATFORM_ALL_DEMO_PATIENTS === 'true') &&
        (!process.env.CROSS_PLATFORM_TEST_PATIENT_ID ||
         patient.patient_id !==
            process.env.CROSS_PLATFORM_TEST_PATIENT_ID)) ||
        Number(patient.mobile_verified) !== 1 ||
        !['Active', 'Contact Verified'].includes(
            patient.account_status
        ) ||
        !consentId) {
        return false;
    }

    const mobile = String(patient.mobile_number)
        .replace(/^\+91/, '');

    const result = db.prepare(`
        UPDATE cross_platform_handoffs
        SET patient_id = ?,
            consent_id = ?,
            approved_at = ?
        WHERE request_id = ?
          AND service_name = 'yoga'
          AND mobile_number = ?
          AND approved_at IS NULL
          AND consumed_at IS NULL
          AND expires_at > ?
    `).run(
        patient.patient_id,
        consentId,
        Date.now(),
        requestId,
        mobile,
        Date.now()
    );

    return result.changes === 1;
}

module.exports = { init, create, approve };
