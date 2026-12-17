'use strict';

const express = require('express');
const auth = require('./cross-platform-auth');
const consent = require('./cross-platform-consent');
const central = require('./cross-platform-db');
const codes = require('./cross-platform-link-code');

module.exports = function identityRouter(db) {
    const router = express.Router();

    router.post('/identity', auth, async (req, res) => {
        res.set('Cache-Control', 'no-store');

        if (req.crossPlatformService !== 'yoga') {
            return res.sendStatus(403);
        }

        const code = String(req.body?.code || '');
        const mobile = String(req.body?.mobile || '')
            .trim().replace(/^\+91/, '');

        if (!/^[a-f0-9]{64}$/.test(code) ||
            !/^[6-9]\d{9}$/.test(mobile)) {
            return res.sendStatus(400);
        }

        try {
            codes.init(db);

            const hash = codes.hash(code);

            const link = db.prepare(`
                SELECT * FROM cross_platform_link_codes
                WHERE code_hash = ?
                  AND service_name = 'yoga'
                  AND purpose IN ('identity', 'legacy')
                  AND used_at IS NULL
                  AND expires_at > ?
            `).get(hash, Date.now());

            if (!link ||
                (!(process.env.CROSS_PLATFORM_ALL_DEMO_PATIENTS === 'true') &&
                 link.patient_id !==
                 process.env.CROSS_PLATFORM_TEST_PATIENT_ID)) {
                return res.sendStatus(403);
            }

            const p = db.prepare(`
                SELECT * FROM patients
                WHERE patient_id = ?
                  AND mobile_verified = 1
                  AND account_status = 'Active'
            `).get(link.patient_id);

            if (!p ||
                String(p.mobile_number).replace(/^\+91/, '') !== mobile ||
                !/^91-\d{4}-\d{4}-\d{4}$/.test(p.health_id)) {
                return res.sendStatus(403);
            }

            const local = consent.getActiveConsent(db, p.patient_id);

            if (!local || local.consent_id !== link.consent_id) {
                return res.sendStatus(403);
            }

            const result = await central.query(`
                SELECT i.patient_id, c.consent_id
                FROM cross_platform.patient_identity i
                JOIN cross_platform.service_accounts a
                  ON a.patient_id = i.patient_id
                JOIN cross_platform.patient_consent c
                  ON c.patient_id = i.patient_id
                WHERE a.service_name = 'ayurveda'
                  AND a.service_account_id = $1
                  AND i.mobile_number = $2
                  AND i.mobile_verified = true
                  AND c.granted = true
                  AND c.notice_version = 'v1'
                  AND c.consent_id = $3
            `, [p.patient_id, '+91' + mobile, link.consent_id]);

            if (result.rowCount !== 1 ||
                consent.getActiveConsent(db, p.patient_id)?.consent_id !== link.consent_id) {
                return res.sendStatus(403);
            }

            const used = db.prepare(`
                UPDATE cross_platform_link_codes
                SET used_at = ?
                WHERE code_hash = ?
                  AND purpose IN ('identity', 'legacy')
                  AND used_at IS NULL
                  AND expires_at > ?
            `).run(Date.now(), hash, Date.now());

            if (used.changes !== 1) {
                return res.sendStatus(403);
            }

            return res.json({
                patientId: p.patient_id,
                centralPatientId: result.rows[0].patient_id,
                healthId: p.health_id,
                name: p.full_name,
                mobile: p.mobile_number,
                mobileVerified: true,
                status: p.account_status
            });

        } catch (error) {
            console.error('[Cross-platform] Identity lookup failed');
            return res.status(503).json({
                message: 'Identity service unavailable'
            });
        }
    });

    return router;
};
