'use strict';

const {
    clinical, longitudinal, svc
} = require('../../libs/common/internal');

async function readRecords(patient, requestId) {
    const pid = encodeURIComponent(patient.patient_id);
    const options = { requestId, timeout: 4000 };

    const [cl, domain, history] = await Promise.all([
        clinical.get(
            `/internal/patients/${pid}/shared-history`,
            options
        ),
        svc('ayurveda').get(
            `/internal/patients/${pid}/shared-assessments`,
            options
        ),
        longitudinal.get(
            `/internal/patients/${pid}/shared-timeline`,
            options
        )
    ]);

    const clinicalAvailable = cl.ok &&
        Array.isArray(cl.data?.records) &&
        Array.isArray(cl.data?.encounters) &&
        Array.isArray(cl.data?.uploads);

    const assessmentsAvailable = domain.ok &&
        Array.isArray(domain.data?.assessments);

    const timelineAvailable = history.ok &&
        Array.isArray(history.data?.timeline);

    if (!clinicalAvailable &&
        !assessmentsAvailable &&
        !timelineAvailable) {
        throw new Error('HISTORY_UNAVAILABLE');
    }

    return {
        schemaVersion: 2,
        healthId: patient.health_id,
        name: patient.full_name,
        sourceService: 'ayurveda',
        readOnly: true,

        records: clinicalAvailable
            ? cl.data.records : [],

        encounters: clinicalAvailable
            ? cl.data.encounters : [],

        uploads: clinicalAvailable
            ? cl.data.uploads : [],

        assessments: assessmentsAvailable
            ? domain.data.assessments : [],

        timeline: timelineAvailable
            ? history.data.timeline : [],

        availability: {
            clinical: clinicalAvailable,
            assessments: assessmentsAvailable,
            timeline: timelineAvailable
        },

        partial: !clinicalAvailable ||
                 !assessmentsAvailable ||
                 !timelineAvailable
    };
}

module.exports = { readRecords };
