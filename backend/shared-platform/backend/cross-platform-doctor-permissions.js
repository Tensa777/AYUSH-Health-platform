'use strict';

const central = require('./cross-platform-db');
const consent = require('./cross-platform-consent');
const local = require('./cross-platform-doctor-local');

async function listRemoteDoctors() {
    const r = await central.query(`
        SELECT doctor_id AS "doctorId",
               doctor_code AS "doctorCode",
               display_name AS name,
               ayush_system AS system,
               service_name AS service
        FROM cross_platform.doctor_directory
        WHERE service_name = 'yoga'
          AND ayush_system = 'Yoga & Naturopathy'
          AND active = true
        ORDER BY display_name
    `);

    return r.rows;
}

async function resolvePatient(db, actor, healthId) {
    if (actor?.role !== 'patient') return null;

    const patient = db.prepare(`
        SELECT p.patient_id, p.health_id
        FROM patients p
        JOIN user_accounts u
          ON u.linked_profile_id = p.patient_id
        WHERE p.health_id = ?
          AND p.patient_id = ?
          AND u.user_id = ?
          AND LOWER(u.account_type) = 'patient'
          AND u.account_status = 'Active'
          AND p.mobile_verified = 1
          AND p.account_status IN ('Active','Contact Verified')
    `).get(
        healthId,
        actor.profileId,
        actor.userId
    );

    if (!patient) return null;

    const local = consent.getActiveConsent(
        db, patient.patient_id
    );

    if (!local) return null;

    const r = await central.query(`
        SELECT i.patient_id,
               c.consent_id AS central_consent_id
        FROM cross_platform.patient_identity i
        JOIN cross_platform.service_accounts a
          ON a.patient_id = i.patient_id
        JOIN cross_platform.patient_consent c
          ON c.patient_id = i.patient_id
        WHERE i.health_id = $1
          AND i.mobile_verified = true
          AND a.service_name = 'ayurveda'
          AND a.service_account_id = $2
          AND c.granted = true
          AND c.notice_version = 'v1'
    `, [
        healthId,
        patient.patient_id
    ]);

    if (r.rowCount !== 1) return null;

    if (consent.getActiveConsent(
        db, patient.patient_id
    )?.consent_id !== local.consent_id) {
        return null;
    }

    return {
        localPatientId: patient.patient_id,
        healthId,
        patientId: r.rows[0].patient_id,
        localConsentId: local.consent_id,
        centralConsentId:
            r.rows[0].central_consent_id
    };
}


async function grantPermissionInternal(db, actor, healthId, doctorId, days = 30) {
    if (typeof doctorId !== 'string' ||
        !doctorId || doctorId.length > 128 ||
        !Number.isInteger(days) ||
        days < 1 || days > 365) {
        return null;
    }

    const patient = await resolvePatient(db, actor, healthId);
    if (!patient) return null;

    const client = await central.getPool().connect();

    try {
        await client.query('BEGIN');

        const identity = await client.query(`
            SELECT patient_id
            FROM cross_platform.patient_identity
            WHERE patient_id = $1
            FOR NO KEY UPDATE
        `, [patient.patientId]);

        if (identity.rowCount !== 1) {
            await client.query('ROLLBACK');
            return null;
        }

        const current = await resolvePatient(db, actor, healthId);

        if (!current ||
            current.patientId !== patient.patientId ||
            current.localConsentId !== patient.localConsentId ||
            current.centralConsentId !== patient.centralConsentId) {
            await client.query('ROLLBACK');
            return null;
        }

        const doctor = await client.query(`
            SELECT doctor_id
            FROM cross_platform.doctor_directory
            WHERE service_name = 'yoga'
              AND doctor_id = $1
              AND active = true
              AND ayush_system = 'Yoga & Naturopathy'
        `, [doctorId]);

        if (doctor.rowCount !== 1) {
            await client.query('ROLLBACK');
            return null;
        }

        await client.query(`
            UPDATE cross_platform.doctor_record_permissions
            SET revoked_at = NOW()
            WHERE patient_id = $1
              AND doctor_service = 'yoga'
              AND doctor_id = $2
              AND source_service = 'ayurveda'
              AND revoked_at IS NULL
        `, [patient.patientId, doctorId]);

        const permissionId = require('node:crypto').randomUUID();

        const result = await client.query(`
            INSERT INTO cross_platform.doctor_record_permissions
            (
                permission_id,
                patient_id,
                doctor_service,
                doctor_id,
                source_service,
                central_consent_id,
                local_consent_id,
                granted_at,
                expires_at
            )
            VALUES (
                $1, $2, 'yoga', $3, 'ayurveda',
                $4, $5, NOW(),
                NOW() + ($6::integer * INTERVAL '1 day')
            )
            RETURNING permission_id, expires_at
        `, [
            permissionId,
            patient.patientId,
            doctorId,
            patient.centralConsentId,
            patient.localConsentId,
            days
        ]);

        local.save(db, {
            permissionId,
            patientId: patient.localPatientId,
            doctorId,
            localConsentId: patient.localConsentId,
            centralConsentId: patient.centralConsentId,
            expiresAt: result.rows[0].expires_at
        });

        try {
            await client.query('COMMIT');
        } catch (error) {
            local.revoke(db, patient.localPatientId, doctorId);
            throw error;
        }

        return result.rows[0];

    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}


async function revokePermissionInternal(db, actor, healthId, doctorId) {
    if (actor?.role !== 'patient' ||
        typeof doctorId !== 'string' ||
        !doctorId || doctorId.length > 128) {
        return null;
    }

    const patient = db.prepare(`
        SELECT p.patient_id, p.health_id
        FROM patients p
        JOIN user_accounts u
          ON u.linked_profile_id = p.patient_id
        WHERE p.health_id = ?
          AND p.patient_id = ?
          AND u.user_id = ?
          AND LOWER(u.account_type) = 'patient'
          AND u.account_status = 'Active'
    `).get(healthId, actor.profileId, actor.userId);

    if (!patient) return null;

    local.revoke(db, patient.patient_id, doctorId);

    const result = await central.query(`
        UPDATE cross_platform.doctor_record_permissions g
        SET revoked_at = NOW()
        FROM cross_platform.patient_identity i,
             cross_platform.service_accounts a
        WHERE g.patient_id = i.patient_id
          AND a.patient_id = i.patient_id
          AND i.health_id = $1
          AND a.service_name = 'ayurveda'
          AND a.service_account_id = $2
          AND g.source_service = 'ayurveda'
          AND g.doctor_service = 'yoga'
          AND g.doctor_id = $3
          AND g.revoked_at IS NULL
    `, [healthId, patient.patient_id, doctorId]);

    return {
        revoked: true,
        affected: result.rowCount
    };
}

async function listPermissions(db, actor, healthId) {
    const patient = await resolvePatient(db, actor, healthId);
    if (!patient) return null;

    const result = await central.query(`
        SELECT g.permission_id AS "permissionId",
               g.doctor_id AS "doctorId",
               d.display_name AS name,
               d.doctor_code AS "doctorCode",
               g.expires_at AS "expiresAt"
        FROM cross_platform.doctor_record_permissions g
        JOIN cross_platform.doctor_directory d
          ON d.service_name = g.doctor_service
         AND d.doctor_id = g.doctor_id
        WHERE g.patient_id = $1
          AND g.source_service = 'ayurveda'
          AND g.doctor_service = 'yoga'
          AND g.local_consent_id = $2
          AND g.central_consent_id = $3
          AND g.revoked_at IS NULL
          AND g.expires_at > NOW()
          AND d.active = true
        ORDER BY d.display_name
    `, [
        patient.patientId,
        patient.localConsentId,
        patient.centralConsentId
    ]);

    return result.rows;
}


let permissionQueue = Promise.resolve();

function serializePermissionChange(handler) {
    const next = permissionQueue.then(handler);
    permissionQueue = next.catch(() => {});
    return next;
}

function grantPermission(...args) {
    return serializePermissionChange(
        () => grantPermissionInternal(...args)
    );
}

function revokePermission(...args) {
    return serializePermissionChange(
        () => revokePermissionInternal(...args)
    );
}

module.exports = {
    revokePermission,
    listPermissions,
    grantPermission,
    listRemoteDoctors,
    resolvePatient
};
