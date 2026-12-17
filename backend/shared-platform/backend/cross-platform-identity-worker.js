'use strict';

const sync = require('./cross-platform-sync');
const consent = require('./cross-platform-consent');

let processing = false;

function reconcilePatients(db) {
    const now = new Date().toISOString();

    const patients = db.prepare(`
        SELECT p.patient_id
        FROM patients p
        WHERE p.mobile_verified = 1
          AND p.account_status IN ('Active', 'Contact Verified')
          AND NOT EXISTS (
              SELECT 1
              FROM cross_platform_identity_outbox q
              WHERE q.patient_id = p.patient_id
          )
    `).all();

    const insert = db.prepare(`
        INSERT INTO cross_platform_identity_outbox
        (patient_id, created_at, next_retry_at)
        VALUES (?, ?, ?)
        ON CONFLICT(patient_id) DO NOTHING
    `);

    return db.transaction(() => {
        let count = 0;

        for (const patient of patients) {
            if (!consent.getActiveConsent(db, patient.patient_id)) {
                continue;
            }

            count += insert.run(
                patient.patient_id, now, now
            ).changes;
        }

        return count;
    })();
}


async function processPending(db) {
    if (processing) return;

    // Keep real-patient synchronization disabled until
    // secure OTP and patient consent rollout are verified.
    if (process.env.CROSS_PLATFORM_IDENTITY_SYNC_ENABLED !== 'true') {
        return;
    }

    processing = true;

    try {
        reconcilePatients(db);

        const rows = db.prepare(`
            SELECT q.*, p.mobile_number, p.mobile_verified,
                   p.health_id, p.account_status
            FROM cross_platform_identity_outbox q
            JOIN patients p ON p.patient_id = q.patient_id
            WHERE q.status = 'pending'
              AND q.next_retry_at <= ?
              AND p.mobile_verified = 1
              AND p.account_status IN ('Active', 'Contact Verified')
            ORDER BY q.next_retry_at
            LIMIT 20
        `).all(new Date().toISOString());

        for (const row of rows) {
            const approved = new Set(
                (process.env.CROSS_PLATFORM_DEMO_PATIENT_IDS || '')
                    .split(',')
                    .map(id => id.trim())
                    .filter(Boolean)
            );

            const allDemoPatients =
                process.env.CROSS_PLATFORM_ALL_DEMO_PATIENTS === 'true';

            if (!allDemoPatients && !approved.has(row.patient_id)) {
                continue;
            }

            const local = consent.getActiveConsent(
                db, row.patient_id
            );

            if (!local) {
                db.prepare(`
                    UPDATE cross_platform_identity_outbox
                    SET next_retry_at = ?
                    WHERE patient_id = ?
                `).run(
                    new Date(Date.now() + 60000).toISOString(),
                    row.patient_id
                );
                continue;
            }

            try {
                await sync.transaction(async client => {
                    const result = await client.query(`
                        SELECT granted, consent_id, notice_version
                        FROM cross_platform.patient_consent
                        WHERE patient_id = $1
                        FOR UPDATE
                    `, [row.patient_id]);

                    const remote = result.rows[0];

                    if (!remote || remote.granted !== true ||
                        remote.notice_version !== 'v1' ||
                        remote.consent_id !== local.consent_id) {
                        throw new Error('Consent unavailable');
                    }

                    await sync.saveHealthIdentity(client, {
                        patientId: row.patient_id,
                        mobile: row.mobile_number,
                        mobileVerified: true,
                        healthId: row.health_id
                    });

                    const latest = consent.getActiveConsent(
                        db, row.patient_id
                    );

                    if (!latest ||
                        latest.consent_id !== local.consent_id) {
                        throw new Error('Consent changed');
                    }
                });

                db.prepare(`
                    UPDATE cross_platform_identity_outbox
                    SET status = 'synced',
                        synced_at = ?, last_error = NULL
                    WHERE patient_id = ?
                `).run(
                    new Date().toISOString(),
                    row.patient_id
                );

                console.log('[Identity Worker] Patient synchronized');

            } catch (error) {
                const attempts = row.attempts + 1;

                const delay = Math.min(
                    3600000,
                    5000 * Math.pow(2, Math.min(attempts, 10))
                );

                db.prepare(`
                    UPDATE cross_platform_identity_outbox
                    SET attempts = ?, next_retry_at = ?,
                        last_error = ?
                    WHERE patient_id = ?
                `).run(
                    attempts,
                    new Date(Date.now() + delay).toISOString(),
                    'Identity synchronization deferred',
                    row.patient_id
                );
            }
        }
    } finally {
        processing = false;
    }
}

module.exports = { processPending, reconcilePatients };
