'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');

const KEY_PATH =
    '/home/ubuntu/.ayush-yoga-record-signing.key';

const TTL = 60000;
const MAX_NONCES = 10000;
const seen = new Map();

function verify(req) {
    try {
        const timestamp = req.get('X-Record-Timestamp');
        const nonce = req.get('X-Record-Nonce');
        const signature = req.get('X-Record-Signature');

        if (!/^\d{13}$/.test(timestamp || '') ||
            !/^[a-f0-9]{32}$/.test(nonce || '') ||
            !/^[a-f0-9]{64}$/.test(signature || '')) {
            return false;
        }

        const now = Date.now();

        if (Math.abs(now - Number(timestamp)) > TTL) {
            return false;
        }

        const key = fs.readFileSync(KEY_PATH, 'utf8').trim();

        if (!/^[a-f0-9]{64}$/.test(key)) return false;

        const { healthId, recipientId, role } = req.body || {};

        const payload = JSON.stringify([
            'ayush-record-read-v1',
            'yoga',
            'ayurveda',
            timestamp,
            nonce,
            healthId,
            recipientId,
            role
        ]);

        const expected = crypto
            .createHmac('sha256', Buffer.from(key, 'hex'))
            .update(payload)
            .digest();

        if (!crypto.timingSafeEqual(
            expected, Buffer.from(signature, 'hex')
        )) return false;

        for (const [id, expires] of seen) {
            if (expires < now) seen.delete(id);
        }

        if (seen.has(nonce) || seen.size >= MAX_NONCES) {
            return false;
        }

        seen.set(nonce, Number(timestamp) + TTL);

        return true;

    } catch {
        return false;
    }
}

module.exports = { verify };
