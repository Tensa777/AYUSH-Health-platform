'use strict';

function init(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS cross_platform_doctor_local (
            permission_id TEXT PRIMARY KEY,
            patient_id TEXT NOT NULL,
            doctor_id TEXT NOT NULL,
            local_consent_id TEXT NOT NULL,
            central_consent_id TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            revoked_at TEXT
        );

        CREATE INDEX IF NOT EXISTS ix_cross_doctor_local
        ON cross_platform_doctor_local(patient_id, doctor_id);
    `);
}

function save(db, permission) {
    init(db);

    db.transaction(() => {
        revoke(db, permission.patientId, permission.doctorId);

        db.prepare(`
            INSERT INTO cross_platform_doctor_local (
                permission_id,
                patient_id,
                doctor_id,
                local_consent_id,
                central_consent_id,
                expires_at
            ) VALUES (?, ?, ?, ?, ?, ?)
        `).run(
            permission.permissionId,
            permission.patientId,
            permission.doctorId,
            permission.localConsentId,
            permission.centralConsentId,
            new Date(permission.expiresAt).toISOString()
        );
    })();
}

function revoke(db, patientId, doctorId) {
    init(db);

    return db.prepare(`
        UPDATE cross_platform_doctor_local
        SET revoked_at = ?
        WHERE patient_id = ?
          AND doctor_id = ?
          AND revoked_at IS NULL
    `).run(
        new Date().toISOString(),
        patientId,
        doctorId
    );
}

function allowed(db, permission) {
    init(db);

    return Boolean(db.prepare(`
        SELECT 1
        FROM cross_platform_doctor_local
        WHERE permission_id = ?
          AND patient_id = ?
          AND doctor_id = ?
          AND local_consent_id = ?
          AND central_consent_id = ?
          AND revoked_at IS NULL
          AND expires_at > ?
    `).get(
        permission.permissionId,
        permission.patientId,
        permission.doctorId,
        permission.localConsentId,
        permission.centralConsentId,
        new Date().toISOString()
    ));
}

module.exports = {
    init,
    save,
    revoke,
    allowed
};
