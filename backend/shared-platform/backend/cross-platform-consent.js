'use strict';

const PURPOSE = 'cross-platform linking';
const NOTICE_VERSION = 'v1';

function getActiveConsent(db, patientId) {
    const consent = db.prepare(`
        SELECT consent_id, consent_status, withdrawn_at, notice_version, captured_at
        FROM consent_records
        WHERE subject_profile_id = ?
        AND purpose = ?
        ORDER BY captured_at DESC, rowid DESC
        LIMIT 1
    `).get(patientId, PURPOSE);

    return (
        consent &&
        consent.consent_status === 'Granted' &&
        consent.notice_version === NOTICE_VERSION &&
        !consent.withdrawn_at
    ) ? consent : null;
}

function hasConsent(db, patientId) {
    return Boolean(getActiveConsent(db, patientId));
}

module.exports = {
    getActiveConsent,
    PURPOSE,
    NOTICE_VERSION,
    hasConsent
};
