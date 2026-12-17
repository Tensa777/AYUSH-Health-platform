'use strict';

function isEligible(patient, service) {
    if (!patient || !patient.patient_id) {
        return false;
    }

    if (Number(patient.mobile_verified) !== 1) {
        return false;
    }

    if (!['Active', 'Contact Verified'].includes(
        patient.account_status
    )) {
        return false;
    }

    if (service === 'yoga' &&
        process.env.CROSS_PLATFORM_MULTI_PATIENT_ENABLED === 'true') {

        // Fail closed until genuine mobile verification
        // is implemented and recorded for each patient.
        return false;
    }

    return Boolean(
        process.env.CROSS_PLATFORM_TEST_PATIENT_ID &&
        patient.patient_id ===
            process.env.CROSS_PLATFORM_TEST_PATIENT_ID
    );
}

module.exports = { isEligible };
