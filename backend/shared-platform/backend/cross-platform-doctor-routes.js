'use strict';

const { authenticate } = require('../../libs/common/http');
const permissions = require('./cross-platform-doctor-permissions');

module.exports = function install(v1, c) {
    function route(method, path, handler) {
        v1[method](path, authenticate, async (req, res) => {
            res.set('Cache-Control', 'no-store');

            if (req.user?.role !== 'patient') {
                return res.sendStatus(403);
            }

            try {
                await handler(req, res);
            } catch {
                return res.status(503).json({
                    message: 'Permission service unavailable. Please retry.'
                });
            }
        });
    }

    route('get', '/patients/:id/remote-doctors',
        async (req, res) => {
            const patient = await permissions.resolvePatient(
                c.db, req.user, req.params.id
            );

            if (!patient) return res.sendStatus(403);

            res.json(await permissions.listRemoteDoctors());
        }
    );

    route('get', '/patients/:id/remote-doctor-permissions',
        async (req, res) => {
            const result = await permissions.listPermissions(
                c.db, req.user, req.params.id
            );

            if (!result) return res.sendStatus(403);
            res.json(result);
        }
    );

    route('post', '/patients/:id/remote-doctor-permissions',
        async (req, res) => {
            const { doctorId, granted, days = 30 } = req.body || {};

            if (typeof granted !== 'boolean') {
                return res.sendStatus(400);
            }

            const result = granted
                ? await permissions.grantPermission(
                    c.db, req.user, req.params.id, doctorId, days
                )
                : await permissions.revokePermission(
                    c.db, req.user, req.params.id, doctorId
                );

            if (!result) return res.sendStatus(403);

            c.audit(req, {
                action: granted
                    ? 'CROSS_PLATFORM_DOCTOR_PERMISSION_GRANTED'
                    : 'CROSS_PLATFORM_DOCTOR_PERMISSION_REVOKED',
                type: 'Patient',
                ref: req.user.profileId,
                result: 'Success'
            });

            res.json(result);
        }
    );
};
