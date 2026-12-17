import { useState } from 'react';
import { platform } from '../api/client';

export default function YogaRecords({ healthId }) {
    const [data, setData] = useState(null);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');

    async function load() {
        setBusy(true);
        setData(null);
        setMessage('');

        try {
            const r = await platform.get(
                `/patients/${encodeURIComponent(healthId)}/yoga-records`
            );

            if (!r.data.available) {
                setMessage(
                    r.data.remoteStatus === 403
                    ? 'Allow record sharing in your Yoga account first.'
                    : 'Yoga records are currently unavailable.'
                );
                return;
            }

            setData(r.data);
        } catch {
            setMessage('Unable to access Yoga records.');
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="card">
            <h3>Yoga health records</h3>
            <p className="muted">
                Shared from Yoga with your permission. Read-only.
            </p>

            <button type="button" onClick={load} disabled={busy}>
                {busy ? 'Loading...' : 'Fetch Yoga records'}
            </button>

            {message && <p>{message}</p>}

            {data && (
                <>
                    <p>Records found: {data.records.length}</p>

                    {data.records.map((r, i) => (
                        <div className="tl" key={i}>
                            {[
                                'savedAt', 'documentType',
                                'problem', 'diagnosis',
                                'advice', 'medicines'
                            ].map(k => r[k] != null && (
                                <p key={k}>
                                    <strong>{k}: </strong>
                                    {typeof r[k] === 'object'
                                        ? JSON.stringify(r[k])
                                        : String(r[k])}
                                </p>
                            ))}
                        </div>
                    ))}
                </>
            )}
        </div>
    );
}
