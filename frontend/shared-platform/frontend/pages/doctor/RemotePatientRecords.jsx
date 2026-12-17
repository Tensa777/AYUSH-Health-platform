
import React, { useState } from 'react';
import { platform } from '../../api/client';

export default function RemotePatientRecords({ healthId }) {
    const [busy, setBusy] = useState(false);
    const [data, setData] = useState(null);
    const [error, setError] = useState('');

    async function fetchRecords() {
        setBusy(true);
        setData(null);
        setError('');

        try {
            const r = await platform.get(
                `/patients/${encodeURIComponent(healthId)}/yoga-records`
            );

            if (!r.data.available) {
                setError(
                    'Yoga records unavailable or patient permission required.'
                );
                return;
            }

            if (r.data.healthId !== healthId ||
                r.data.readOnly !== true ||
                r.data.sourceService !== 'yoga') {
                throw new Error('Invalid remote response');
            }

            setData(r.data);

        } catch {
            setError(
                'Unable to access Yoga records. Verify Health ID and patient consent.'
            );
        } finally {
            setBusy(false);
        }
    }

    const sections = [
        ['Clinical records and prescriptions', 'records'],
        ['Yoga assessments and therapy', 'assessments'],
        ['Consultations', 'encounters'],
        ['Reports and uploads', 'uploads'],
        ['Longitudinal history', 'timeline']
    ];

    return (
        <section className="card"
            style={{ marginTop: 20, padding: 16 }}>

            <h3>Cross-platform patient lookup</h3>

            <p>Health ID: {healthId || 'Enter Health ID'}</p>

            <button
                type="button"
                disabled={busy ||
                    !/^91-\d{4}-\d{4}-\d{4}$/.test(healthId || '')}
                onClick={fetchRecords}
            >
                {busy ? 'Fetching...' : 'Fetch Yoga patient records'}
            </button>

            {error && <p role="alert">{error}</p>}

            {data && (
                <div>
                    <h3>Yoga patient history</h3>
                    <p>Read-only cross-platform records</p>

                    {data.partial && (
                        <p>Some record services are unavailable.</p>
                    )}

                    {sections.map(([label, field]) => {
                        const rows = data[field];

                        return (
                            <details key={field}>
                                <summary>
                                    {label} ({
                                        Array.isArray(rows)
                                            ? rows.length
                                            : 'Unavailable'
                                    })
                                </summary>

                                {Array.isArray(rows) &&
                                    rows.map((row, i) => (
                                        <pre key={i}
                                            style={{
                                                whiteSpace: 'pre-wrap',
                                                overflowWrap: 'anywhere'
                                            }}>
                                            {JSON.stringify(row, null, 2)}
                                        </pre>
                                    ))
                                }
                            </details>
                        );
                    })}
                </div>
            )}
        </section>
    );
}
