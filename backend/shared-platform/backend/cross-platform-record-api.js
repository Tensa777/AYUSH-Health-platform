'use strict';

const express = require('express');
const auth = require('./cross-platform-auth');
const signature = require('./cross-platform-record-signature');
const { authorize } = require('./cross-platform-record-access');
const { readRecords } = require('./cross-platform-record-read');

module.exports = function createRecordAPI(db) {
    const router = express.Router();

    router.post('/records/read', auth, async (req, res) => {
        res.set('Cache-Control', 'no-store');

        if (req.crossPlatformService !== 'yoga' ||
            process.env.CROSS_PLATFORM_RECORD_READ_ENABLED !== 'true') {
            return res.sendStatus(403);
        }

        const { healthId, recipientId, role } = req.body || {};

        if (!['patient', 'practitioner'].includes(role)) {
            return res.sendStatus(403);
        }

        if (typeof healthId !== 'string' ||
            typeof recipientId !== 'string' ||
            !/^91-\d{4}-\d{4}-\d{4}$/.test(healthId) ||
            !/^[a-f0-9-]{36}$/i.test(recipientId)) {
            return res.sendStatus(400);
        }

        if (!signature.verify(req)) {
            return res.sendStatus(403);
        }

        const request = { healthId, recipientId, role };

        try {
            const patient = await authorize(db, request);
            if (!patient) return res.sendStatus(403);

            const data = await readRecords(patient, req.id);

            // Recheck consent before releasing records.
            const confirmed = await authorize(db, request);

            if (!confirmed ||
                confirmed.patient_id !== patient.patient_id ||
                confirmed.grantId !== patient.grantId ||
                confirmed.localConsentId !== patient.localConsentId ||
                confirmed.centralConsentId !== patient.centralConsentId) {
                return res.sendStatus(403);
            }

            require('./context').audit(req, {
                action: 'CROSS_PLATFORM_RECORD_READ',
                type: 'Patient',
                ref: patient.patient_id,
                result: 'Success',
                reason: `Yoga ${role} consent-authorized read; recipient=${recipientId}`
            });

            return res.json(data);

        } catch {
            return res.status(503).json({
                message: 'Remote records temporarily unavailable.'
            });
        }
    });

    return router;
};
