import { useEffect, useState } from 'react';
import { platform } from '../api/client';
import YogaRecordConsent from './YogaRecordConsent';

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

  const requestId = new URLSearchParams(
    window.location.search
  ).get('yogaRequest') ||
    sessionStorage.getItem('ayushYogaRequest');

  const validRequest =
    /^[a-f0-9]{64}$/.test(requestId || '');

  const approveYoga = async () => {
    if (!validRequest || !consent?.granted ||
        consent.pending || busy) return;

    setBusy(true);
    setMessage('');

    try {
      const r = await platform.post(
        `/patients/${encodeURIComponent(healthId)}/cross-platform-link-code`,
        {
          serviceName: 'yoga',
          mode: 'handoff',
          requestId,
          approved: true
        }
      );

      if (r.data.approved !== true) {
        throw new Error('Approval failed');
      }

      sessionStorage.removeItem('ayushYogaRequest');

      setMessage(
        'Yoga linking approved. Return to your original Yoga tab.'
      );
    } catch {
      setMessage(
        'Approval failed or request expired. Retry from Yoga.'
      );
    } finally {
      setBusy(false);
    }
  };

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

      {validRequest && (
        <div className="banner info">
          <h3>Authorize Yoga account linking</h3>
          <p>
            Approve sharing your verified identity and
            existing Health ID with Yoga only if you
            initiated this request yourself.
          </p>
          <button
            type="button"
            disabled={busy || !consent?.granted || consent.pending}
            onClick={approveYoga}
          >
            Approve Yoga linking
          </button>
        </div>
      )}

      {message && <p role="status">{message}</p>}

      <YogaRecordConsent
        key={healthId}
        healthId={healthId}
        linked={Boolean(consent?.granted && !consent.pending)}
      />

    </div>
  );
}
