'use strict';

const db = require('./cross-platform-db');

async function getConsent(patientId, client = db) {
    const result = await client.query(
        `SELECT granted, consent_id, notice_version
         FROM cross_platform.patient_consent
         WHERE patient_id = $1`,
        [patientId]
    );

    return result.rows[0] || null;
}

async function hasConsent(patientId, client = db) {
    const consent = await getConsent(patientId, client);

    return Boolean(
        consent &&
        consent.granted === true &&
        consent.notice_version === 'v1'
    );
}

async function setConsent(patientId, consentId, granted, noticeVersion, client = db) {
    if (typeof granted !== 'boolean' || noticeVersion !== 'v1') {
        throw new Error('Invalid consent decision');
    }

    await client.query(
        `INSERT INTO cross_platform.patient_consent
         (patient_id, consent_id, granted, notice_version, updated_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (patient_id) DO UPDATE SET
           consent_id = EXCLUDED.consent_id,
           granted = EXCLUDED.granted,
           notice_version = EXCLUDED.notice_version,
           updated_at = NOW()`,
        [patientId, consentId, granted, noticeVersion]
    );
}

module.exports = {
    getConsent,
    hasConsent,
    setConsent
};
