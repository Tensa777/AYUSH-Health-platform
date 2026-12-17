'use strict';
const doctorLocal = require('./cross-platform-doctor-local');

const consent = require('./cross-platform-consent');
const central = require('./cross-platform-db');

async function authorizeInternal(db, request) {
    const { healthId, recipientId, role } = request;

    if (!/^91-\d{4}-\d{4}-\d{4}$/.test(healthId || '') ||
        !recipientId ||
        !['patient', 'practitioner'].includes(role)) {
        return null;
    }

    const patient = db.prepare(`
        SELECT patient_id, health_id, full_name
        FROM patients
        WHERE health_id = ?
          AND mobile_verified = 1
          AND account_status IN ('Active', 'Contact Verified')
          AND EXISTS (
              SELECT 1 FROM user_accounts u
              WHERE u.linked_profile_id = patients.patient_id
                AND LOWER(u.account_type) = 'patient'
                AND u.account_status = 'Active'
          )
    `).get(healthId);

    if (!patient) return null;

    const local = consent.getActiveConsent(db, patient.patient_id);
    if (!local) return null;

    if (role === 'practitioner') {
        const permission = await central.query(`
            SELECT g.permission_id,
                   c.consent_id AS central_consent_id
            FROM cross_platform.patient_identity i
            JOIN cross_platform.service_accounts a
              ON a.patient_id = i.patient_id
            JOIN cross_platform.patient_consent c
              ON c.patient_id = i.patient_id
            JOIN cross_platform.doctor_record_permissions g
              ON g.patient_id = i.patient_id
            JOIN cross_platform.doctor_directory d
              ON d.service_name = g.doctor_service
             AND d.doctor_id = g.doctor_id
            WHERE i.health_id = $1
              AND i.mobile_verified = true
              AND a.service_name = 'ayurveda'
              AND a.service_account_id = $2
              AND c.granted = true
              AND c.notice_version = 'v1'
              AND g.doctor_service = 'yoga'
              AND g.doctor_id = $3
              AND g.source_service = 'ayurveda'
              AND g.local_consent_id = $4
              AND g.central_consent_id = c.consent_id::text
              AND g.revoked_at IS NULL
              AND g.expires_at > NOW()
              AND d.active = true
              AND d.ayush_system = 'Yoga & Naturopathy'
            ORDER BY g.granted_at DESC
            LIMIT 1
        `, [
            healthId,
            patient.patient_id,
            recipientId,
            local.consent_id
        ]);

        if (permission.rowCount !== 1) return null;

        if (consent.getActiveConsent(db, patient.patient_id)
            ?.consent_id !== local.consent_id) {
            return null;
        }

        return {
            ...patient,
            grantId: permission.rows[0].permission_id,
            localConsentId: local.consent_id,
            centralConsentId:
                permission.rows[0].central_consent_id
        };
    }

    const result = await central.query(`
        SELECT i.patient_id, y.service_account_id, c.consent_id AS central_consent_id
        FROM cross_platform.patient_identity i
        JOIN cross_platform.service_accounts a
          ON a.patient_id = i.patient_id
        JOIN cross_platform.service_accounts y
          ON y.patient_id = i.patient_id
        JOIN cross_platform.patient_consent c
          ON c.patient_id = i.patient_id
        WHERE i.health_id = $1
          AND i.mobile_verified = true
          AND a.service_name = 'ayurveda'
          AND a.service_account_id = $2
          AND y.service_name = 'yoga'
          AND c.granted = true
          AND c.notice_version = 'v1'
    `, [healthId, patient.patient_id]);

    if (result.rowCount !== 1) return null;

    if (role === 'patient' &&
        result.rows[0].service_account_id !== recipientId) {
        return null;
    }

    const grant = db.prepare(`
        SELECT grant_id
        FROM cross_platform_record_grants
        WHERE patient_id = ?
          AND recipient_service = 'yoga'
          AND recipient_role = ?
          AND recipient_id = ?
          AND record_scope = 'Ayurveda'
          AND linking_consent_id = ?
          AND central_consent_id = ?
          AND revoked_at IS NULL
          AND expires_at > ?
        LIMIT 1
    `).get(
        patient.patient_id,
        role,
        recipientId,
        local.consent_id,
        result.rows[0].central_consent_id,
        new Date().toISOString()
    );

    if (!grant) return null;

    if (consent.getActiveConsent(db, patient.patient_id)
        ?.consent_id !== local.consent_id) {
        return null;
    }

    return {
        ...patient,
        grantId: grant.grant_id,
        localConsentId: local.consent_id,
        centralConsentId: result.rows[0].central_consent_id
    };
}


async function authorize(db, request) {
    const result = await authorizeInternal(db, request);

    if (!result) return null;

    if (request.role === 'practitioner') {
        const allowed = doctorLocal.allowed(db, {
            permissionId: result.grantId,
            patientId: result.patient_id,
            doctorId: request.recipientId,
            localConsentId: result.localConsentId,
            centralConsentId: result.centralConsentId
        });

        if (!allowed) return null;
    }

    return result;
}

module.exports = { authorize };
