'use strict';

const express = require('express');
const auth = require('./cross-platform-auth');
const sync = require('./cross-platform-sync');
const consent = require('./cross-platform-consent');
const link = require('./cross-platform-link-code');

module.exports = function createCrossPlatformAPI(db) {
    const router = express.Router();

    router.use(auth);
    link.init(db);

    function denied(res) {
        return res.status(403).json({
            message: 'Linking or consent authorization denied.'
        });
    }

    function localConsent(patientId) {
        if (!patientId ||
            patientId !== process.env.CROSS_PLATFORM_TEST_PATIENT_ID) {
            return null;
        }

        const patient = db.prepare(`
            SELECT * FROM patients
            WHERE patient_id = ?
            AND mobile_verified = 1
            AND account_status IN ('Active', 'Contact Verified')
        `).get(patientId);

        return patient
            ? consent.getActiveConsent(db, patientId)
            : null;
    }

    async function verifyConsent(client, patientId, expectedId) {
        const result = await client.query(`
            SELECT granted, consent_id, notice_version
            FROM cross_platform.patient_consent
            WHERE patient_id = $1
            FOR UPDATE
        `, [patientId]);

        const remote = result.rows[0];
        const local = localConsent(patientId);

        if (!local || !remote ||
            remote.granted !== true ||
            remote.notice_version !== 'v1' ||
            remote.consent_id !== local.consent_id ||
            (expectedId && local.consent_id !== expectedId)) {
            throw new Error('CONSENT_DENIED');
        }

        return local.consent_id;
    }

    router.post('/link', async (req, res) => {
        const b = req.body || {};
        const service = req.crossPlatformService;

        if (!/^[a-f0-9]{64}$/.test(String(b.code || '')) ||
            !sync.UUID.test(String(b.serviceAccountId || ''))) {
            return res.status(400).json({
                message: 'Invalid linking request.'
            });
        }

        const codeHash = link.hash(b.code);

        const row = db.prepare(`
            SELECT * FROM cross_platform_link_codes
            WHERE code_hash = ?
            AND service_name = ?
            AND used_at IS NULL
            AND expires_at > ?
        `).get(codeHash, service, Date.now());

        if (!row || !localConsent(row.patient_id)) {
            return denied(res);
        }


        const patient = db.prepare(`
            SELECT patient_id, mobile_number, mobile_verified
            FROM patients WHERE patient_id = ?
        `).get(row.patient_id);

        if (!patient || Number(patient.mobile_verified) !== 1 ||
            b.mobileVerified !== true ||
            typeof b.mobileNumber !== 'string') {
            return denied(res);
        }

        function normalizeMobile(value) {
            const digits = String(value || '').replace(/\D/g, '');
            if (/^[6-9]\d{9}$/.test(digits)) return '+91' + digits;
            if (/^91[6-9]\d{9}$/.test(digits)) return '+' + digits;
            return null;
        }

        const mobile = normalizeMobile(patient.mobile_number);

        if (!mobile || mobile !== normalizeMobile(b.mobileNumber)) {
            return denied(res);
        }

        const consumed = db.prepare(`
            UPDATE cross_platform_link_codes
            SET used_at = ?
            WHERE code_hash = ?
            AND used_at IS NULL
            AND expires_at > ?
        `).run(Date.now(), codeHash, Date.now());

        if (consumed.changes !== 1) {
            return denied(res);
        }

        try {
            await sync.transaction(async client => {
                await verifyConsent(
                    client, row.patient_id, row.consent_id
                );

                await sync.savePatientIdentity(client, {
                    patientId: row.patient_id,
                    mobile: mobile,
                    mobileVerified: true
                });

                await sync.linkServiceAccount(client, {
                    patientId: row.patient_id,
                    serviceName: service,
                    serviceAccountId: b.serviceAccountId
                });

                await verifyConsent(
                    client, row.patient_id, row.consent_id
                );
            });

            return res.json({ linked: true });

        } catch (error) {
            if (error.message === 'CONSENT_DENIED') {
                return denied(res);
            }

            return res.status(503).json({
                message: 'Linking failed. Request a new code.'
            });
        }
    });

    async function handleEvent(req, res, type) {
        const b = req.body || {};
        const service = req.crossPlatformService;

        if (!sync.UUID.test(String(b.eventId || '')) ||
            !sync.UUID.test(String(b.serviceAccountId || ''))) {
            return res.status(400).json({
                message: 'Invalid event.'
            });
        }

        const at = new Date(b.occurredAt);

        if (!Number.isFinite(at.getTime()) ||
            at.getTime() > Date.now() + 60000) {
            return res.status(400).json({
                message: 'Invalid event timestamp.'
            });
        }

        if (type === 'record' &&
            (typeof b.sourceRecordId !== 'string' ||
             !b.sourceRecordId.trim() ||
             b.sourceRecordId.length > 255)) {
            return res.status(400).json({
                message: 'Invalid record reference.'
            });
        }

        try {
            await sync.transaction(async client => {
                const result = await client.query(`
                    SELECT patient_id
                    FROM cross_platform.service_accounts
                    WHERE service_name = $1
                    AND service_account_id = $2
                `, [service, b.serviceAccountId]);

                const mapping = result.rows[0];

                if (!mapping) {
                    throw new Error('CONSENT_DENIED');
                }

                const patientId = mapping.patient_id;

                const consentId = await verifyConsent(
                    client, patientId
                );

                const local = localConsent(patientId);

                if (!local || !local.captured_at ||
                    !Number.isFinite(Date.parse(local.captured_at)) ||
                    at.getTime() < Date.parse(local.captured_at)) {
                    throw new Error('CONSENT_DENIED');
                }

                if (type === 'login') {
                    await sync.recordLogin(client, {
                        eventId: b.eventId,
                        patientId,
                        serviceName: service,
                        loginAt: at.toISOString(),
                        authMethod: 'service-authenticated'
                    });
                } else {
                    await sync.saveLongitudinalRecord(client, {
                        eventId: b.eventId,
                        patientId,
                        serviceName: service,
                        sourceRecordId: b.sourceRecordId,
                        recordType: 'record',
                        recordedAt: at.toISOString()
                    });
                }

                await verifyConsent(
                    client, patientId, consentId
                );
            });

            return res.json({ synchronized: true });

        } catch (error) {
            if (error.message === 'CONSENT_DENIED') {
                return denied(res);
            }

            return res.status(503).json({
                message: 'Synchronization temporarily unavailable.'
            });
        }
    }

    router.post('/login', (req, res) =>
        handleEvent(req, res, 'login')
    );

    router.post('/record', (req, res) =>
        handleEvent(req, res, 'record')
    );

    return router;
};
