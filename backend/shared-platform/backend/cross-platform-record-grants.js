'use strict';

const { randomUUID } = require('node:crypto');

function grantPatientAccess(db, patientId, yogaAccountId, consentId, centralConsentId) {
    if (!patientId || !yogaAccountId || !consentId || !centralConsentId) {
        throw new Error('INVALID_IDENTITY');
    }

    const now = new Date().toISOString();
    const expiresAt = new Date(
        Date.now() + 30 * 24 * 60 * 60 * 1000
    ).toISOString();

    const execute = () => {
        db.prepare(`
            UPDATE cross_platform_record_grants
            SET revoked_at = ?
            WHERE patient_id = ?
              AND recipient_service = 'yoga'
              AND recipient_role = 'patient'
              AND revoked_at IS NULL
        `).run(now, patientId);

        const grantId = randomUUID();

        db.prepare(`
            INSERT INTO cross_platform_record_grants (
                grant_id, patient_id, recipient_service,
                recipient_role, recipient_id,
                record_scope, linking_consent_id, central_consent_id, granted_at, expires_at
            ) VALUES (?, ?, 'yoga', 'patient', ?,
                      'Ayurveda', ?, ?, ?, ?)
        `).run(
            grantId, patientId, yogaAccountId,
            consentId, centralConsentId, now, expiresAt
        );

        return { grantId, expiresAt };
    };

    return db.inTransaction
        ? execute()
        : db.transaction(execute)();
}

function revokePatientAccess(db, patientId) {
    return db.prepare(`
        UPDATE cross_platform_record_grants
        SET revoked_at = ?
        WHERE patient_id = ?
          AND recipient_service = 'yoga'
          AND revoked_at IS NULL
    `).run(new Date().toISOString(), patientId).changes;
}

module.exports = {
    grantPatientAccess,
    revokePatientAccess
};
