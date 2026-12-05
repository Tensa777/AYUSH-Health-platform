import { useEffect, useState } from 'react';
import { NavLink, Navigate, Outlet } from 'react-router-dom';
import TopBar from './TopBar';
import { useLang } from '../i18n';
import { getSession } from '../utils/session';
import { platform } from '../api/client';

const tabs = [['services', 'AYUSH Services'], ['appointments', 'Appointments'], ['add', 'Add record'], ['timeline', 'Timeline'], ['medicines', 'Medicines'], ['uploads', 'Reports & notifications'], ['profile', 'Profile'], ['privacy', 'Privacy']];

export default function PatientShell() {
  const s = getSession();
  const { t } = useLang();
  const [unread,setUnread]=useState(0);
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
  useEffect(()=>{if(s?.healthId)platform.get(`/clinical/patients/${encodeURIComponent(s.healthId)}/notifications`).then(r=>setUnread(r.data.unread||0)).catch(()=>{});},[s?.healthId]);
  if (!s || s.role !== 'patient') return <Navigate to="/" replace />;
  return (
    <>
      <TopBar />
      <nav className="pills">
        {tabs.map(([p, l]) => (
          <NavLink key={p} to={`/patient/${p}`} className={({ isActive }) => `pill${isActive ? ' on' : ''}`}>{t(l)}{p==='uploads'&&unread>0?` (${unread})`:''}</NavLink>
        ))}
      </nav>
      <div className="container">
        <div style={{ margin: '16px 0' }}>
          <button type="button" onClick={openWhatsApp} disabled={waBusy}
            style={{ background: '#25D366', color: '#fff' }}>
            {waBusy ? 'Opening WhatsApp...' : '💬 Chat with us on WhatsApp'}
          </button>
          {waError && <p className="muted" role="alert">{waError}</p>}
        </div>
        <Outlet />
      </div>
    </>
  );
}
