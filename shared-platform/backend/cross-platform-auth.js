'use strict';

const crypto = require('node:crypto');

const SERVICE_KEYS = {
    unani: 'CROSS_PLATFORM_UNANI_KEY',
    siddha: 'CROSS_PLATFORM_SIDDHA_KEY',
    yoga: 'CROSS_PLATFORM_YOGA_KEY'
};

function crossPlatformAuth(req, res, next) {
    const service = String(
        req.get('X-AYUSH-Service') || ''
    ).toLowerCase();

    if (!Object.hasOwn(SERVICE_KEYS, service)) {
        return res.status(403).json({
            message: 'Unsupported service'
        });
    }

    const expected = process.env[SERVICE_KEYS[service]];
    const provided = req.get('X-AYUSH-Service-Key');

    if (!expected || !provided) {
        return res.status(401).json({
            message: 'Service authentication required'
        });
    }

    const a = crypto.createHash('sha256')
        .update(expected).digest();

    const b = crypto.createHash('sha256')
        .update(provided).digest();

    if (!crypto.timingSafeEqual(a, b)) {
        return res.status(401).json({
            message: 'Invalid service credentials'
        });
    }

    req.crossPlatformService = service;
    next();
}

module.exports = crossPlatformAuth;
