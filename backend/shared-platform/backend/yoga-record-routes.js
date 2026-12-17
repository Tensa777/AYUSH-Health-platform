'use strict';

const { authenticate } = require('../../libs/common/http');
const consent = require('./cross-platform-consent');
const { readYogaRecords } = require('./yoga-record-client');

module.exports = function install(v1, c) {
    const db = c.db;

    function verifiedDoctor(req) {
        const actor = req.user;

        if (!actor || actor.role !== 'practitioner' ||
            !actor.profileId || !actor.userId || !actor.code) {
            return null;
        }

        return db.prepare(`
            SELECT d.doctor_id, d.doctor_code
            FROM doctors d
            JOIN user_accounts u
              ON u.linked_profile_id = d.doctor_id
            WHERE d.doctor_id = ?
              AND u.user_id = ?
              AND d.doctor_code = ?
              AND LOWER(u.account_type) = 'doctor'
              AND u.account_status = 'Active'
              AND d.profile_status IN ('Approved','Active')
              AND d.ayush_system = 'Ayurveda'
        `).get(
            actor.profileId,
            actor.userId,
            actor.code
        );
    }

    function ownPatient(req) {
        if (req.user?.role !== 'patient') return null;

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
        `).get(
            req.user.profileId,
            req.params.id,
            req.user.userId
        );
    }

    v1.get('/patients/:id/yoga-records', authenticate,
        async (req, res) => {
            res.set('Cache-Control', 'no-store');

            try {
                if (req.user?.role === 'practitioner') {
                    const doctor = verifiedDoctor(req);
                    if (!doctor) return res.sendStatus(403);

                    const healthId = req.params.id;

                    if (!/^91-\d{4}-\d{4}-\d{4}$/.test(healthId)) {
                        return res.sendStatus(400);
                    }

                    const remote = await readYogaRecords(
                        req.user, healthId
                    );

                    if (!verifiedDoctor(req)) {
                        return res.sendStatus(403);
                    }

                    if (!remote.available) {
                        return res.status(
                            remote.status === 403 ? 403 : 503
                        ).json({
                            available: false,
                            records: [],
                            message: 'Remote record unavailable or access not authorized.'
                        });
                    }

                    c.audit(req, {
                        action: 'CROSS_PLATFORM_DOCTOR_YOGA_READ',
                        type: 'Patient',
                        ref: healthId,
                        result: 'Success',
                        reason: 'Consent-authorized remote history'
                    });

                    return res.json({
                        ...remote.data,
                        available: true,
                        readOnly: true
                    });
                }

                const p = ownPatient(req);
                if (!p) return res.sendStatus(403);

                const active = consent.getActiveConsent(db, p.patient_id);
                if (!active) return res.sendStatus(403);

                const remote = await readYogaRecords(
                    req.user, p.health_id
                );

                if (!ownPatient(req) ||
                    consent.getActiveConsent(db, p.patient_id)
                        ?.consent_id !== active.consent_id) {
                    return res.sendStatus(403);
                }

                if (!remote.available) {
                    return res.json({
                        available: false,
                        remoteStatus: remote.status,
                        records: []
                    });
                }

                c.audit(req, {
                    action: 'CROSS_PLATFORM_YOGA_RECORD_READ',
                    type: 'Patient',
                    ref: p.patient_id,
                    result: 'Success'
                });

                return res.json({
                    ...remote.data,
                    available: true
                });

            } catch {
                return res.status(503).json({
                    available: false,
                    records: []
                });
            }
        }
    );
};
