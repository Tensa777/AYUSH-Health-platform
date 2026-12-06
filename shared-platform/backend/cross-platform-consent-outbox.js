'use strict';

const globalConsent = require('./cross-platform-global-consent');

let processing = false;

function init(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS cross_platform_consent_outbox (
            patient_id TEXT PRIMARY KEY,
            consent_id TEXT NOT NULL,
            granted INTEGER NOT NULL,
            notice_version TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    `);
}

function enqueue(db, patientId, consentId, granted, version) {
    init(db);

    db.prepare(`
        INSERT INTO cross_platform_consent_outbox
        (patient_id, consent_id, granted, notice_version, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(patient_id) DO UPDATE SET
            consent_id = excluded.consent_id,
            granted = excluded.granted,
            notice_version = excluded.notice_version,
            created_at = excluded.created_at
    `).run(
        patientId,
        consentId,
        granted ? 1 : 0,
        version,
        new Date().toISOString()
    );
}

async function processPending(db) {
    if (processing) return;
    processing = true;

    try {
        init(db);

        const rows = db.prepare(`
            SELECT * FROM cross_platform_consent_outbox
            ORDER BY granted ASC, created_at ASC
            LIMIT 10
        `).all();

        for (const row of rows) {
            try {
                await globalConsent.setConsent(
                    row.patient_id,
                    row.consent_id,
                    Boolean(row.granted),
                    row.notice_version
                );

                db.prepare(`
                    DELETE FROM cross_platform_consent_outbox
                    WHERE patient_id = ? AND consent_id = ?
                `).run(row.patient_id, row.consent_id);

            } catch {
                console.error('[Cross-Platform] Consent retry pending');
            }
        }
    } finally {
        processing = false;
    }
}

module.exports = { init, enqueue, processPending };
