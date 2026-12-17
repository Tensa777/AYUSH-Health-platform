'use strict';

module.exports = function initRecordSharing(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS cross_platform_record_grants (
            grant_id TEXT PRIMARY KEY,
            patient_id TEXT NOT NULL,
            recipient_service TEXT NOT NULL
                CHECK (recipient_service = 'yoga'),
            recipient_role TEXT NOT NULL
                CHECK (recipient_role IN ('patient', 'practitioner')),
            recipient_id TEXT NOT NULL,
            record_scope TEXT NOT NULL
                CHECK (record_scope = 'Ayurveda'),
            linking_consent_id TEXT NOT NULL,
            granted_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            revoked_at TEXT,
            FOREIGN KEY (patient_id)
                REFERENCES patients(patient_id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS ix_cross_record_grants
        ON cross_platform_record_grants (
            patient_id,
            recipient_service,
            recipient_role,
            recipient_id
        );
    `);

    const columns = db.prepare(
        "PRAGMA table_info(cross_platform_record_grants)"
    ).all();

    if (!columns.some(c => c.name === 'central_consent_id')) {
        db.transaction(() => {
            db.exec(`
                ALTER TABLE cross_platform_record_grants
                ADD COLUMN central_consent_id TEXT
            `);

            db.exec(`
                UPDATE cross_platform_record_grants
                SET central_consent_id = linking_consent_id
                WHERE central_consent_id IS NULL
            `);
        })();
    }
};
