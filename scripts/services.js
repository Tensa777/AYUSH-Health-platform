// Central Integrator processes.
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
module.exports = {
  ROOT,
  PROCESSES: [
    ['bus', 'backend/event-bus/backend/server.js'],
    ['platform', 'backend/shared-platform/backend/server.js'],
    ['clinical', 'backend/services/common-clinical-service/backend/server.js'],
    ['longitudinal', 'backend/longitudinal-record-service/backend/server.js'],
    ['integrations', 'backend/integrations/backend/server.js'],
    ['gateway', 'backend/api-gateway/backend/server.js'],
  ],
};
