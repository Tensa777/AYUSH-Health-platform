'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');

function sign(body) {
    const key = fs.readFileSync(
        '/home/ubuntu/.ayush-ayurveda-record-signing.key',
        'utf8'
    ).trim();

    if (!/^[a-f0-9]{64}$/.test(key)) {
        throw new Error('Invalid signing key');
    }

    const timestamp = String(Date.now());
    const nonce = crypto.randomBytes(16).toString('hex');

    const payload = JSON.stringify([
        'ayush-record-read-v1',
        'ayurveda',
        'yoga',
        timestamp,
        nonce,
        body.healthId,
        body.recipientId,
        body.role
    ]);

    return {
        'X-Record-Timestamp': timestamp,
        'X-Record-Nonce': nonce,
        'X-Record-Signature': crypto
            .createHmac('sha256', Buffer.from(key, 'hex'))
            .update(payload)
            .digest('hex')
    };
}

async function readYogaRecords(actor, healthId) {
    if (!actor?.profileId ||
        !['patient', 'practitioner'].includes(actor.role) ||
        !/^91-\d{4}-\d{4}-\d{4}$/.test(healthId || '')) {
        return { available: false, status: 403 };
    }

    const endpoint = process.env.YOGA_RECORD_API_URL;

    if (!endpoint || !endpoint.startsWith('https://')) {
        return { available: false, status: 503 };
    }

    const body = {
        healthId,
        recipientId: actor.profileId,
        role: actor.role
    };

    try {
        const response = await fetch(endpoint, {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.timeout(8000),
            headers: {
                'Content-Type': 'application/json',
                'X-AYUSH-Service': 'ayurveda',
                ...sign(body)
            },
            body: JSON.stringify(body)
        });

        if (!response.ok) {
            return {
                available: false,
                status: response.status
            };
        }

        const data = await response.json();

        if (data.healthId !== healthId ||
            data.sourceService !== 'yoga' ||
            data.readOnly !== true ||
            !Array.isArray(data.records)) {
            return { available: false, status: 502 };
        }

        return { available: true, status: 200, data };

    } catch {
        return { available: false, status: 503 };
    }
}

module.exports = { sign, readYogaRecords };
