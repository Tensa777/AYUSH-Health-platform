// Shared Platform (port 5001): identity, registration, OTP, face, patient profile, doctors / clinics, consent, admin, audit.
// Owns shared-platform/database/platform.db. It never touches clinical data (encounters, records, AYUSH forms).
try { require('dotenv').config(); } catch (e) { /* optional */ }
process.env.SERVICE_NAME = 'platform';
const express = require('express');
const { createService, finish, listen, authenticate } = require('../../libs/common/http');
const { SERVICES } = require('../../libs/common/config');
const { isMobile } = require('../../libs/common/validate');
const c = require('./context');

const app = createService('platform');
const v1 = express.Router();
const internal = express.Router();

// Face recognition (shared by every role), demo Aadhaar / ABHA
const face = require('./face')(v1, { checkOtp: c.checkProof, audit: c.audit, isMobile });
require('./aadhaar')(v1, { audit: c.audit });
require('./aadhaar').installAbha(v1);

require('./routes-registration')(v1, c, face);
require('./routes-auth')(v1, c, face);
require('./routes-patient')(v1, c);
require('./cross-platform-record-routes')(v1, c);
require('./yoga-record-routes')(v1, c);
require('./cross-platform-doctor-routes')(v1, c);
require('./routes-admin')(v1, c);
require('./routes-internal')(internal, c);

if (process.env.SEED_DEMO !== '0') require('./seed')();

app.use('/cross-platform', require('./cross-platform-identity')(c.db));
if (process.env.CROSS_PLATFORM_RECORD_READ_ENABLED === 'true') {
    app.use('/cross-platform', require('./cross-platform-record-api')(c.db));
}
app.use('/cross-platform', require('./cross-platform-api')(c.db));
app.use('/internal', internal);
app.use('/', v1);
finish(app, 'platform');
listen(app, 'platform');
c.events.subscribe('platform', `${SERVICES.platform.url}/internal/events`, ['clinical.record.created', 'clinical.assessment.saved']);
void authenticate;

// Optional cross-platform synchronization worker.
// Disabled unless explicitly enabled.
if (process.env.CROSS_PLATFORM_WORKER_ENABLED === 'true') {
    const worker = require('./cross-platform-worker');
    const crossPlatformDb = require('./db');

    const timer = setInterval(() => {

        require('./cross-platform-identity-worker')
          .processPending(crossPlatformDb)
          .catch(() => {
            console.error('[Identity Worker] Execution failed');
          });


        require('./cross-platform-consent-outbox')
          .processPending(crossPlatformDb)
          .catch(() => {
            console.error('[Cross-Platform] Consent retry failed');
          });

        worker.processPendingRecords(crossPlatformDb).catch(() => {
            console.error('[Cross-Platform] Record sync failed');
        });

        worker.processPending(crossPlatformDb).catch(() => {
            console.error('[Cross-Platform] Worker execution failed');
        });
    }, 5000);

    timer.unref();

    console.log('[Cross-Platform] Background worker enabled');
}
