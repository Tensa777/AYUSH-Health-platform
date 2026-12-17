import { useEffect, useState } from 'react';
import { platform } from '../api/client';

export default function YogaRecordConsent({ healthId, linked }) {
  const [permission, setPermission] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const endpoint =
    `/patients/${encodeURIComponent(healthId)}/cross-platform-record-consent`;

  useEffect(() => {
    let active = true;
    setPermission(null);
    setMessage('');

    platform.get(endpoint)
      .then(r => {
        if (active) setPermission(r.data);
      })
      .catch(() => {
        if (active) setMessage('Record permission unavailable.');
      });

    return () => { active = false; };
  }, [endpoint, linked]);

  async function update(granted) {
    if (busy || !permission || (granted && !linked)) return;

    setBusy(true);
    setMessage('');

    try {
      await platform.post(endpoint, { granted });

      const r = await platform.get(endpoint);
      setPermission(r.data);

      setMessage(granted
        ? 'Yoga record permission saved.'
        : 'Yoga record permission withdrawn.');
    } catch (e) {
      setMessage(e.response?.status === 403
        ? 'Complete Ayurveda–Yoga account linking first.'
        : 'Unable to confirm permission. Refresh and retry.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h3>Share Ayurveda Records with Yoga</h3>

      <p>
        Allow your linked Yoga patient account to view
        your Ayurveda clinical records for 30 days.
      </p>

      <p className="muted">
        Read-only access. Your original records remain
        in Ayurveda. Doctor access requires separate
        permission.
      </p>

      <p>
        Permission: <strong>
          {!permission ? 'Unavailable' :
            permission.granted ? 'Granted' : 'Not granted'}
        </strong>
      </p>

      {permission?.granted && permission.expiresAt && (
        <p>
          Expires: {new Date(permission.expiresAt)
            .toLocaleString('en-IN')}
        </p>
      )}

      <button
        type="button"
        disabled={
          busy || !permission ||
          (!linked && !permission.granted)
        }
        onClick={() => update(!permission.granted)}
      >
        {busy ? 'Saving...' :
          permission?.granted
            ? 'Withdraw Yoga record access'
            : 'Allow Yoga record access'}
      </button>

      {message && <p role="status">{message}</p>}
    </div>
  );
}
