import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { platform } from '../api/client';
import FaceCapture, { warmFace } from '../components/FaceCapture';
import Field from '../components/Field';
import OtpBox from '../components/OtpBox';
import TopBar from '../components/TopBar';
import { useLang } from '../i18n';
import { onlyDigits } from '../utils/aadhaar';
import { setSession } from '../utils/session';

const ROLES = [['patient', 'Patient'], ['practitioner', 'Doctor'], ['facility', 'Clinic / Hospital'], ['admin', 'Admin / Auditor']];
const HOME = { patient: '/patient/add', practitioner: '/doctor', facility: '/clinic', admin: '/admin' };
const HINT = {
  patient: 'Patients: create your record first.',
  practitioner: 'Demo doctor: 9000000001 (a new OTP is shown after you continue)',
  facility: 'Demo clinic: 9000000005 (a new OTP is shown after you continue)',
  admin: 'Demo admin: 9000000009 · auditor: 9000000008 (a new OTP is shown after you continue)',
};

// Start screen for everyone: 1) mobile number  2) face scan  3) a NEW one-time code sent to that number  ->  signed in, details fetched.
// (Without a camera / registered face: the one-time code alone.)
function preserveYogaRequest() {
  const requestId = new URLSearchParams(
    window.location.search
  ).get('yogaRequest');

  if (/^[a-f0-9]{64}$/.test(requestId || '')) {
    sessionStorage.setItem('ayushYogaRequest', requestId);
  }
}

preserveYogaRequest();

export default function Landing() {
  const nav = useNavigate();
  const { t } = useLang();
  const [role, setRole] = useState('patient');
  const [mobile, setMobile] = useState('');
  const [info, setInfo] = useState(null); // { faceRegistered, accounts }
  const [useOtp, setUseOtp] = useState(false);
  const [otp, setOtp] = useState('');
  const [faceToken, setFaceToken] = useState(''); // set after the face matched; the OTP step comes next
  const [addFace, setAddFace] = useState(null); // after an OTP sign-in without a face
  const [msg, setMsg] = useState('');
  const [crossPlatformMatch, setCrossPlatformMatch] = useState(null);
  const [linkConsent, setLinkConsent] = useState(false);
  useEffect(() => { const id = setTimeout(warmFace, 600); return () => clearTimeout(id); }, []); // load the face models while the person types the number
  const [busy, setBusy] = useState(false);
  const [waBusy, setWaBusy] = useState(false);
  const [waError, setWaError] = useState('');

  async function openWhatsApp() {
    setWaBusy(true);
    setWaError('');
    try {
      const response = await platform.get('/whatsapp/contact');
      const url = response.data?.url;
      if (!url || !/^https:\/\/wa\.me\/\d+$/.test(url)) {
        throw new Error('Invalid WhatsApp contact link.');
      }
      window.location.assign(url);
    } catch (error) {
      setWaError(error.response?.data?.message || 'Unable to open WhatsApp right now.');
    } finally {
      setWaBusy(false);
    }
  }


  const fail = (err) => { const c = err.response?.status; setMsg(c && c < 500 ? t(err.response.data?.message || 'Please check the details.') : t('Could not reach the server. Retry in a moment.')); };
  const reset = () => { setInfo(null); setUseOtp(false); setOtp(''); setFaceToken(''); setMsg(''); setAddFace(null); setCrossPlatformMatch(null); setLinkConsent(false); };

  const next = async (ev) => {
    ev.preventDefault();
    if (!/^[6-9]\d{9}$/.test(mobile)) return setMsg(t('Enter a valid 10-digit mobile number'));
    setBusy(true); setMsg('');
    try {
      const r = await platform.post('/face/status', { mobile });
      setInfo(r.data);
      setUseOtp(false);
    } catch (err) { fail(err); } finally { setBusy(false); }
  };

  const enter = (data, tokenless) => { setSession({ ...data, mobile }); const yogaRequest = sessionStorage.getItem('ayushYogaRequest');

    if (data.role === 'patient' &&
        /^[a-f0-9]{64}$/.test(yogaRequest || '')) {
      nav('/patient/privacy');
    } else {
      nav(HOME[data.role]);
    } return tokenless; };

  const faceLogin = async (cap) => {
    setMsg('');
    try {
      const v = await platform.post('/face/verify', { mobile, descriptor: cap.descriptor, liveness: true });
      setFaceToken(v.data.faceToken); setOtp(''); // face matched -> now a fresh OTP is sent to this number
    } catch (err) { fail(err); }
  };

  const otpLogin = async (ev) => {
    ev.preventDefault();
    if (!/^\d{6}$/.test(otp)) return setMsg(t('Enter the 6-digit OTP'));
    setBusy(true); setMsg('');
    try {
      const l = await platform.post('/auth/login', { mobile, otp, role, ...(faceToken ? { faceToken } : {}) });
      if (!l.data.faceRegistered) setAddFace(l.data); else enter(l.data);
    } catch (err) {
      if (err.response?.status === 409 && err.response?.data?.crossPlatformMatch) {
        setCrossPlatformMatch(err.response.data.patient);
        setLinkConsent(false);
        setMsg('');
      } else {
        if (err.response?.data?.message?.includes('face check expired')) setFaceToken('');
        fail(err);
      }
    } finally { setBusy(false); }
  };

  const linkYogaAccount = async () => {
    if (!linkConsent) return setMsg(t('Please confirm consent before linking.'));
    setBusy(true); setMsg('');
    try {
      const r = await platform.post('/auth/cross-platform/link', {
        mobile, otp, consent: true
      });
      enter(r.data);
    } catch (err) {
      fail(err);
    } finally { setBusy(false); }
  };

  const enrolAfterOtp = async (cap) => {
    try { await platform.post('/face/enroll', { mobile, otp, descriptor: cap.descriptor, liveness: true, consent: true }); enter({ ...addFace, faceRegistered: true }); } catch (err) { fail(err); }
  };

  const hasAccount = info && info.accounts.includes(role);

  return (
    <><TopBar /><div className="container"><div className="card">
      <h2>{t('Your Ayurveda health history, in one place')}</h2>
      <p className="muted">{t('Ayurveda consultations, assessments, diagnosis and therapy records.')}</p>
      <div className="field"><label>{t('Sign in as')}</label>
        <div className="seg">{ROLES.map(([k, l]) => (
          <button key={k} type="button" className={role === k ? 'on' : ''} onClick={() => { setRole(k); setMsg(''); setAddFace(null); }}>{t(l)}</button>))}</div></div>
      {msg && <div className="banner err">{msg}</div>}

      {!info && (
        <form onSubmit={next} noValidate>
          <Field field={{ name: 'mobile', label: 'Mobile number', digits: 10 }} value={mobile} onChange={(n, v) => { setMobile(onlyDigits(v, 10)); setMsg(''); }} />
          <button type="submit" disabled={busy}>{busy ? t('Please wait...') : t('Continue')}</button>
        </form>
      )}

      {role === 'patient' && !info && (
        <div style={{ margin: '16px 0' }}>
          <button type="button" onClick={openWhatsApp} disabled={waBusy}
            style={{ background: '#25D366', color: '#fff' }}>
            {waBusy ? 'Opening WhatsApp...' : '💬 Chat with us on WhatsApp'}
          </button>
          {waError && <p className="muted" role="alert">{waError}</p>}
        </div>
      )}

      {info && !hasAccount && !crossPlatformMatch && !useOtp && (
        <div>
          <div className="banner info">{t('No {role} account for {mobile} yet.', { role: t(ROLES.find((r) => r[0] === role)[1]), mobile })}</div>
          {role === 'patient' && (
            <p className="muted">
              {t('New to Ayurveda? Create your patient account to get started.')}
            </p>
          )}
          <button type="button" onClick={() => nav(`/register/${{ patient: 'patient', practitioner: 'doctor', facility: 'clinic', admin: 'admin' }[role]}`, { state: { mobile } })}>{t('Create an account')}</button>{' '}
          {role === 'patient' && (
            <button type="button" className="secondary"
              onClick={() => { setUseOtp(true); setMsg(''); }}>
              {t('Already registered with Yoga? Link account')}
            </button>
          )}{' '}
          <button type="button" className="secondary" onClick={reset}>{t('Use another number')}</button>
        </div>
      )}

      {crossPlatformMatch && (
        <div className="banner info">
          <h3>{t('Existing Yoga account found')}</h3>
          <p>{t('Name')}: <strong>{crossPlatformMatch.name}</strong></p>
          <p>{t('Mobile')}: <strong>{crossPlatformMatch.mobile}</strong></p>
          <label style={{ display: 'block', margin: '12px 0' }}>
            <input type="checkbox" checked={linkConsent}
              onChange={(e) => setLinkConsent(e.target.checked)} />
            {' '}{t('I consent to link my existing Yoga identity with my Ayurveda account. This does not share my medical records.')}
          </label>
          <button type="button" disabled={busy || !linkConsent} onClick={linkYogaAccount}>
            {busy ? t('Please wait...') : t('Link my Yoga account')}
          </button>{' '}
          <button type="button" className="secondary" onClick={reset}>{t('Cancel')}</button>
        </div>
      )}

      {info && hasAccount && addFace && (
        <div>
          <div className="banner ok">{t('Signed in. Add your face so next time you can sign in with just a scan.')}</div>
          <FaceCapture buttonLabel={`📷 ${t('Add my face')}`} onCaptured={enrolAfterOtp} />
          <button type="button" className="secondary" onClick={() => enter(addFace)}>{t('Skip for now')}</button>
        </div>
      )}

      {info && hasAccount && !addFace && !useOtp && !faceToken && (
        <div>
          <p>{t('Mobile number')}: <strong>{mobile}</strong> <button type="button" className="linkbtn" onClick={reset}>{t('Change')}</button></p>
          <FaceCapture buttonLabel={`📷 ${t('Scan my face')}`} onCaptured={faceLogin} />
          <button type="button" className="linkbtn" onClick={() => { setUseOtp(true); setMsg(''); }}>{t('Use OTP instead')}</button>
        </div>
      )}

      {info && !crossPlatformMatch && !addFace && (hasAccount || (role === 'patient' && !hasAccount)) && (useOtp || faceToken) && (
        <form onSubmit={otpLogin} noValidate>
          <p>{t('Mobile number')}: <strong>{mobile}</strong> <button type="button" className="linkbtn" onClick={reset}>{t('Change')}</button></p>
          {faceToken && <div className="banner ok">{t('Face matched. Now enter the OTP we just sent to this number.')}</div>}
          <OtpBox key={`${mobile}-${faceToken ? 'face' : 'otp'}`} mobile={mobile} value={otp} onChange={(v) => { setOtp(v); setMsg(''); }} />
          <button type="submit" disabled={busy}>{busy ? t('Please wait...') : t('Sign in')}</button>{' '}
          {info.faceRegistered && <button type="button" className="secondary" onClick={() => { setUseOtp(false); setFaceToken(''); setOtp(''); setMsg(''); }}>{faceToken ? t('Scan my face again') : t('Use my face instead')}</button>}
        </form>
      )}

      <p className="muted" style={{ marginTop: 14 }}>{t(HINT[role])}</p>
      <p>{t('New here?')} <Link to="/register">{t('Create an account')}</Link></p>
    </div></div></>
  );
}
