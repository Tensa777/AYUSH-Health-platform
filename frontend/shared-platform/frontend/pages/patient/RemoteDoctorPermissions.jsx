import React, { useEffect, useState } from 'react';
import { platform } from '../../api/client';

export default function RemoteDoctorPermissions({ healthId }) {
    const [doctors, setDoctors] = useState([]);
    const [permissions, setPermissions] = useState([]);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');

    const base = `/patients/${healthId}`;

    async function refresh() {
        setBusy(true);
        setMessage('');

        try {
            const [d, p] = await Promise.all([
                platform.get(`${base}/remote-doctors`),
                platform.get(`${base}/remote-doctor-permissions`)
            ]);

            setDoctors(d.data);
            setPermissions(p.data);
        } catch {
            setDoctors([]);
            setPermissions([]);
            setMessage(
                'Cross-platform permissions unavailable. Check linking consent or retry.'
            );
        } finally {
            setBusy(false);
        }
    }

    useEffect(() => {
        if (healthId) refresh();
    }, [healthId]);

    async function change(doctorId, granted) {
        setBusy(true);
        setMessage('');

        try {
            await platform.post(
                `${base}/remote-doctor-permissions`,
                { doctorId, granted, days: 30 }
            );

            await refresh();
        } catch {
            setMessage(
                'Permission update could not be confirmed. Please retry.'
            );
        } finally {
            setBusy(false);
        }
    }

    return (
        <section className="card" style={{ marginBottom: 20 }}>
            <h3>Cross-platform doctor access</h3>

            <p>
                Allow selected Yoga doctors to view your Ayurveda
                health records for 30 days. Access is read-only.
            </p>

            <button disabled={busy} onClick={refresh}>
                Refresh doctors
            </button>

            {message && <p role="status">{message}</p>}

            {doctors.map(d => {
                const permission = permissions.find(
                    p => p.doctorId === d.doctorId
                );

                return (
                    <div key={d.doctorId}
                        style={{
                            padding: 12,
                            borderBottom: '1px solid #ddd'
                        }}>
                        <strong>{d.name}</strong>
                        <p>{d.doctorCode} — {d.system}</p>

                        <p>
                            {permission
                                ? 'Access granted'
                                : 'Access not granted'}
                        </p>

                        {permission && (
                            <p>
                                Expires: {
                                    new Date(
                                        permission.expiresAt
                                    ).toLocaleDateString()
                                }
                            </p>
                        )}

                        <button
                            disabled={busy}
                            onClick={() =>
                                change(d.doctorId, !permission)
                            }
                        >
                            {permission
                                ? 'Revoke access'
                                : 'Allow access'}
                        </button>
                    </div>
                );
            })}
        </section>
    );
}
