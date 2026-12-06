import { useEffect, useState } from 'react';
import { platform } from '../api/client';
import { formatIST } from '../utils/time';

const services = ['ayurveda', 'yoga', 'siddha', 'unani'];
const names = {
  ayurveda: 'Ayurveda',
  yoga: 'Yoga',
  siddha: 'Siddha',
  unani: 'Unani'
};

export default function CrossPlatformHistory({ healthId }) {
  const [data, setData] = useState(null);
  const [status, setStatus] = useState('loading');

  useEffect(() => {
    let active = true;
    setData(null);
    setStatus('loading');

    platform.get(`/patients/${encodeURIComponent(healthId)}/cross-platform-history`)
      .then(r => {
        if (active) {
          setData(r.data);
          setStatus('ready');
        }
      })
      .catch(e => {
        if (active) {
          setStatus(e.response?.status === 403
            ? 'consent' : 'error');
        }
      });

    return () => { active = false; };
  }, [healthId]);

  return (
    <div className="card">
      <h3>Cross-Platform Health History</h3>
      <p className="muted">
        Your connected AYUSH accounts, login activity and health record references.
      </p>

      {status === 'loading' && <p>Loading history...</p>}

      {status === 'consent' && (
        <p>Enable cross-platform permission in Privacy settings.</p>
      )}

      {status === 'error' && (
        <p>Login history is temporarily unavailable.</p>
      )}

      {status === 'ready' && data && (
        <>
          <h4>Connected services</h4>

          {services.map(service => (
            <p key={service}>
              <strong>{names[service]}</strong>
              {' - '}
              {data.accounts.some(a => a.serviceName === service)
                ? 'Connected' : 'Not linked'}
            </p>
          ))}


          <h4>Longitudinal health records</h4>

          {(data.records || []).length === 0 && (
            <p className="muted">No synchronized health records yet.</p>
          )}

          {(data.records || []).map(record => (
            <div className="tl" key={record.recordId}>
              <strong>
                {names[record.serviceName] || record.serviceName}
              </strong>
              <p>{record.recordType}</p>
              <p className="muted">
                {formatIST(record.recordedAt)}
              </p>
            </div>
          ))}

          <h4>Recent login activity</h4>

          {data.logins.length === 0 && (
            <p className="muted">No synchronized login activity yet.</p>
          )}

          {data.logins.map(login => (
            <div className="tl" key={login.loginId}>
              <strong>{names[login.serviceName]}</strong>
              <p className="muted">{formatIST(login.loginAt)}</p>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
