import IntegratedHistory from './IntegratedHistory';
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { platform } from '../../api/client';
import TopBar from '../../components/TopBar';
import { formatHealthId, onlyDigits } from '../../utils/aadhaar';
import { getSession } from '../../utils/session';

export default function FindPatient() {
  const nav = useNavigate();
  const s = getSession();

  const [id, setId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState(null);
  const [remote, setRemote] = useState(null);
  const [notice, setNotice] = useState('');

  if (!s || s.role !== 'practitioner') {
    return <Navigate to="/" replace />;
  }

  const open = async (e) => {
    e.preventDefault();

    if (onlyDigits(id, 14).length !== 14) {
      setError('Health Record ID must be 14 digits');
      return;
    }

    setBusy(true);
    setError('');
    setNotice('');
    setLocal(null);
    setRemote(null);

    try {
      const [localResult, remoteResult] =
        await Promise.allSettled([
          platform.get(`/patients/${id}/summary`, {
            params: {system: 'Ayurveda'}
          }),
          platform.get(`/patients/${id}/yoga-records`)
        ]);

      const localData = localResult.status === 'fulfilled'
        ? localResult.value.data : null;

      const remoteData = remoteResult.status === 'fulfilled'
        ? remoteResult.value.data : null;

      const validLocal = localData?.healthId === id;

      const validRemote =
        remoteData?.available === true &&
        remoteData.healthId === id &&
        remoteData.sourceService === 'yoga' &&
        remoteData.readOnly === true;

      if (validLocal) setLocal(localData);
      if (validRemote) setRemote(remoteData);

      const status = remoteResult.status === 'rejected'
        ? remoteResult.reason?.response?.status
        : remoteData?.remoteStatus;

      if (!validRemote) {
        const message =
          !status || status >= 500
            ? 'Yoga history is temporarily unavailable.'
            : status === 403
              ? 'Yoga record access requires patient permission.'
              : 'No accessible Yoga history returned.';

        setNotice(message);
      }

      if (!validLocal && !validRemote) {
        setError('No accessible patient record. Verify Health ID and patient permissions.');
      }
    } catch {
      setError('Unable to open patient record.');
    } finally {
      setBusy(false);
    }
  };

  const continueConsultation = () => {
    if (!local?.consultationId) return;

    sessionStorage.setItem('activePatient', JSON.stringify({
      name: local.name,
      healthId: local.healthId,
      consultationId: local.consultationId,
      extracted: local.lastExtracted || null
    }));

    nav(`/ayurveda/consultations/${local.consultationId}/prakriti-vikriti`);
  };

  return (
    <>
      <TopBar />

      <div className="container">
        <div className="card">
          <div className="row between"
            style={{alignItems:'center',gap:12,flexWrap:'wrap'}}>
            <h2>Ayurveda doctor workspace</h2>

            <button type="button" className="secondary"
              onClick={() => nav('/doctor/appointments')}>
              View appointment requests
            </button>
          </div>

          <h3>Open a patient record</h3>

          <p className="muted">
            Access authorized Ayurveda and Yoga patient
            records using one Health Record ID.
          </p>

          {error && <div className="banner err">{error}</div>}

          <form onSubmit={open} noValidate>
            <div className="field">
              <label htmlFor="hid">Health Record ID</label>

              <input
                id="hid"
                inputMode="numeric"
                placeholder="91-1234-5678-9012"
                value={id}
                disabled={busy}
                onChange={e => {
                  setId(formatHealthId(e.target.value));
                  setError('');
                  setNotice('');
                  setLocal(null);
                  setRemote(null);
                }}
              />
            </div>

            <div className="field">
              <label>AYUSH system</label>
              <div className="banner info">
                Ayurveda service (dedicated frontend)
              </div>
            </div>

            <button type="submit" disabled={busy}>
              {busy ? 'Opening...' : 'Open record'}
            </button>
          </form>
        </div>

        {local && (
          <section className="card" style={{marginTop:20}}>
            <h3>Ayurveda patient record</h3>
            <h2>{local.name}</h2>
            <p>Health ID: {local.healthId}</p>
            {local.gender && <p>Gender: {local.gender}</p>}
            {local.dob && <p>Date of birth: {local.dob}</p>}

            {local.consultationId ? (
              <button type="button" onClick={continueConsultation}>
                Continue consultation
              </button>
            ) : (
              <p>No active Ayurveda consultation available.</p>
            )}
          </section>
        )}

        {notice && (
          <div className="banner info" style={{marginTop:16}}>
            {notice}
          </div>
        )}

        {remote && <IntegratedHistory data={remote}/>}
      </div>
    </>
  );
}
