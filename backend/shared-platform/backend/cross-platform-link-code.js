'use strict';

const crypto = require('node:crypto');

function init(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS cross_platform_link_codes (
            code_hash TEXT PRIMARY KEY,
            patient_id TEXT NOT NULL,
            service_name TEXT NOT NULL,
            consent_id TEXT NOT NULL,
            expires_at INTEGER NOT NULL,
            used_at INTEGER
        )
    `);

    const columns = db.prepare(
        'PRAGMA table_info(cross_platform_link_codes)'
    ).all();

    if (!columns.some(c => c.name === 'purpose')) {
        db.exec(`
            ALTER TABLE cross_platform_link_codes
            ADD COLUMN purpose TEXT NOT NULL DEFAULT 'legacy'
        `);
    }
}

function hash(code) {
    return crypto.createHash('sha256')
        .update(String(code))
        .digest('hex');
}

function issue(db, patientId, serviceName, consentId, purpose = 'legacy') {
    if (!['legacy', 'identity', 'mapping'].includes(purpose)) {
        throw new Error('Invalid authorization purpose');
    }
    if (!['unani', 'siddha', 'yoga'].includes(serviceName)) {
        throw new Error('Unsupported service');
    }

    init(db);

    const code = crypto.randomBytes(32).toString('hex');

    db.prepare(`
        INSERT INTO cross_platform_link_codes
        (code_hash, patient_id, service_name,
         consent_id, expires_at, purpose)
        VALUES (?, ?, ?, ?, ?, ?)
    `).run(
        hash(code),
        patientId,
        serviceName,
        consentId,
        Date.now() + 300000,
        purpose
    );

    return code;
}

function issuePair(db, patientId, serviceName, consentId) {
    init(db);

    return db.transaction(() => ({
        identityCode: issue(db, patientId, serviceName, consentId, 'identity'),
        mappingCode: issue(db, patientId, serviceName, consentId, 'mapping'),
        expiresIn: 300
    }))();
}

module.exports = { init, hash, issue, issuePair };
