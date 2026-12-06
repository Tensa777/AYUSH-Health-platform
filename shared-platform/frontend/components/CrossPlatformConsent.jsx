import { useEffect, useState } from 'react';
import { platform } from '../api/client';

export default function CrossPlatformConsent({ healthId }) {
  const [consent, setConsent] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const endpoint = `/patients/${encodeURIComponent(healthId)}/cross-platform-consent`;

  useEffect(() => {
    let active = true;
    setConsent(null);

    platform.get(endpoint)
      .then(r => { if (active) setConsent(r.data); })
      .catch(() => {
        if (active) setMessage('Could not load connectivity settings.');
      });

    return () => { active = false; };
  }, [endpoint]);

  const update = async (granted) => {
    if (!consent || busy) return;

    setBusy(true);
    setMessage('');

    try {
      const r = await platform.post(endpoint, {
        granted,
        noticeVersion: consent.noticeVersion
      });

      if (r.status === 202 || r.data.pending) {
        setConsent(previous => ({
          ...previous,
          granted,
          pending: true
        }));

        setMessage(granted
          ? 'Permission requested. Shared synchronization pending.'
          : 'Local permission withdrawn. Shared withdrawal pending.');

        return;
      }

      setConsent(r.data);
      setMessage(granted
        ? 'Connectivity permission saved.'
        : 'Connectivity permission withdrawn.');
    } catch {
      setMessage('Could not save permission. Please retry.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <h3>Cross-Platform Connectivity</h3>

      <p className="muted">
        Ayurveda, Yoga, Siddha and Unani
      </p>

      <p>
        Allow verified account linking using your mobile
        number, combined login history and references to
        your health records across AYUSH services.
      </p>

      <p className="muted">
        Individual services retain their own records.
        Doctor access is controlled separately.
        You can withdraw this permission at any time.
        Service integration is currently under development.
      </p>

      <p>
        Permission: <strong>
          {consent === null ? 'Unavailable' :
            consent.pending ? 'Synchronization pending' : consent.granted ? 'Granted' : 'Not granted'}
        </strong>
      </p>

      <button
        type="button"
        disabled={busy || consent === null}
        onClick={() => update(!consent.granted)}
      >
        {busy ? 'Saving...' :
          consent?.granted ? 'Withdraw permission' :
          'Allow connectivity'}
      </button>

      {message && <p role="status">{message}</p>}
    </div>
  );
}
