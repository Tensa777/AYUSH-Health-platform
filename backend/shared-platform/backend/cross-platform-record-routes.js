'use strict';

const { authenticate } = require('../../libs/common/http');
const central = require('./cross-platform-db');
const consent = require('./cross-platform-consent');
const grants = require('./cross-platform-record-grants');
const initSchema = require('./cross-platform-record-schema');

module.exports = function install(v1, c) {
    const db = c.db;
    initSchema(db);

    function ownPatient(req) {
        if (req.user.role !== 'patient') return null;

        return db.prepare(`
            SELECT p.patient_id, p.health_id
            FROM patients p
            JOIN user_accounts u
              ON u.linked_profile_id = p.patient_id
            WHERE p.patient_id = ?
              AND p.health_id = ?
              AND u.user_id = ?
              AND LOWER(u.account_type) = 'patient'
              AND u.account_status = 'Active'
              AND p.mobile_verified = 1
              AND p.account_status IN ('Active', 'Contact Verified')
        `).get(req.user.profileId, req.params.id, req.user.userId);
    }

    const route = '/patients/:id/cross-platform-record-consent';

    v1.get(route, authenticate, (req, res) => {
        res.set('Cache-Control', 'no-store');

        const p = ownPatient(req);
        if (!p) return res.sendStatus(403);

        const activeConsent = consent.getActiveConsent(db, p.patient_id);
        const grant = db.prepare(`
            SELECT grant_id, expires_at
            FROM cross_platform_record_grants
            WHERE patient_id = ?
              AND recipient_service = 'yoga'
              AND recipient_role = 'patient'
              AND linking_consent_id = ?
              AND revoked_at IS NULL
              AND expires_at > ?
            ORDER BY granted_at DESC
            LIMIT 1
        `).get(p.patient_id, activeConsent?.consent_id || '', new Date().toISOString());

        res.json({
            granted: Boolean(grant && consent.getActiveConsent(db, p.patient_id)),
            expiresAt: grant?.expires_at || null,
            service: 'yoga'
        });
    });

    v1.post(route, authenticate, async (req, res) => {
        res.set('Cache-Control', 'no-store');

        const p = ownPatient(req);
        if (!p) return res.sendStatus(403);

        if (req.body?.granted === false) {
            db.transaction(() => {
                grants.revokePatientAccess(db, p.patient_id);
                c.audit(req, {
                    action: 'CROSS_PLATFORM_RECORD_REVOKE',
                    type: 'Patient',
                    ref: p.patient_id,
                    result: 'Success'
                });
            })();
            return res.json({ granted: false });
        }

        if (req.body?.granted !== true) {
            return res.sendStatus(400);
        }

        const local = consent.getActiveConsent(db, p.patient_id);
        if (!local) return res.sendStatus(403);

        try {
            const result = await central.query(`
                SELECT y.service_account_id, c.consent_id AS central_consent_id
                FROM cross_platform.patient_identity i
                JOIN cross_platform.service_accounts a
                  ON a.patient_id = i.patient_id
                JOIN cross_platform.service_accounts y
                  ON y.patient_id = i.patient_id
                JOIN cross_platform.patient_consent c
                  ON c.patient_id = i.patient_id
                WHERE i.health_id = $1
                  AND i.mobile_verified = true
                  AND a.service_name = 'ayurveda'
                  AND a.service_account_id = $2
                  AND y.service_name = 'yoga'
                  AND c.granted = true
                  AND c.notice_version = 'v1'
            `, [p.health_id, p.patient_id]);

            if (result.rowCount !== 1 ||
                consent.getActiveConsent(db, p.patient_id)
                    ?.consent_id !== local.consent_id) {
                return res.sendStatus(403);
            }

            if (!ownPatient(req)) return res.sendStatus(403);

            const grant = db.transaction(() => {
            const created = grants.grantPatientAccess(
                db,
                p.patient_id,
                result.rows[0].service_account_id,
                local.consent_id,
                result.rows[0].central_consent_id
            );

                c.audit(req, {
                    action: 'CROSS_PLATFORM_RECORD_GRANT',
                    type: 'Patient',
                    ref: p.patient_id,
                    result: 'Success'
                });
                return created;
            })();

            return res.json({ granted: true, ...grant });

        } catch {
            return res.status(503).json({
                message: 'Record sharing temporarily unavailable.'
            });
        }
    });
};
