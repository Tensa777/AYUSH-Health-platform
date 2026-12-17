// OTP, login, session (refresh / logout) and "my details".
const { isMobile, bool } = require('../../libs/common/validate');
const { ACCOUNT_TYPE, ROLE_OF, EVENTS } = require('../../libs/common/config');
const { authenticate } = require('../../libs/common/http');
const security = require('../../libs/common/security');
const { clinical } = require('../../libs/common/internal');
const crossSync = require('./cross-platform-sync');

const OTP_SHOW = process.env.OTP_SHOW !== '0'; // local demo: show OTP on screen. Configure an SMS provider for real delivery.

module.exports = function install(v1, c, face) {
  const { db, now, audit, checkOtp, checkProof, otpStore, userFor, liveDoctor, adminCtx, issueAccessToken, ACCESS_TTL, SESSION_MAX, uuid, rnd, uniqueCode, events } = c;
  const sec = security;

  // (asked from the Integrations service), always printed in this service's terminal, and shown on screen in demo mode
  v1.post('/auth/otp/send', async (req, res) => {
    const mobile = String((req.body || {}).mobile || '');
    if (!isMobile(mobile)) return res.status(400).json({ message: 'Enter a valid 10-digit mobile number.' });
    const r = otpStore.issue(mobile);
    if (!r.ok) return res.status(429).json({ message: r.message, wait: r.wait });
    // No messaging app integration: local demo OTP is shown in the web UI and terminal.
    const via = 'screen';
    console.log(`[OTP] +91 ${mobile}  ->  ${r.code}   (valid 5 minutes)`);
    audit(req, { action: 'OTP_SENT', type: 'user', reason: via });
    return res.json({ sent: true, via, expiresIn: r.expiresIn, resendIn: r.resendIn, ...(OTP_SHOW ? { demoOtp: r.code } : {}) });
  });

  // Registration after a face scan: checks the code once; the steps that follow need no second code.
  v1.post('/auth/otp/confirm', (req, res) => {
    const { mobile, otp } = req.body || {};
    if (!isMobile(mobile)) return res.status(400).json({ message: 'Enter a valid 10-digit mobile number.' });
    const o = checkOtp(mobile, otp);
    if (!o.ok) return res.status(o.status).json({ message: o.message });
    return res.json({ ok: true });
  });

  // Logout: the token is remembered as revoked until it would have expired anyway; the gateway checks this on every call.
  v1.post('/auth/logout', authenticate, (req, res) => {
    const t = sec.verify((req.get('Authorization') || '').replace(/^Bearer /, ''));
    if (t) db.prepare('INSERT OR IGNORE INTO revoked_tokens (nonce,user_id,revoked_at,expires_at) VALUES (?,?,?,?)').run(t.n, t.u, now(), t.exp);
    audit(req, { action: 'LOGOUT', type: 'user', ref: req.user.userId });
    return res.json({ ok: true });
  });
  // Refresh: swap a still-valid token for a new one (the session itself ends SESSION_MAX_HOURS after sign-in).
  v1.post('/auth/refresh', authenticate, (req, res) => {
    const t = sec.verify((req.get('Authorization') || '').replace(/^Bearer /, ''));
    if (!t || t.k !== 'access') return res.status(401).json({ message: 'Please sign in again.' });
    if (Date.now() / 1000 - t.s0 > SESSION_MAX) return res.status(401).json({ message: 'Your session has ended. Please sign in again.' });
    const user = db.prepare('SELECT * FROM user_accounts WHERE user_id = ?').get(t.u);
    if (!user || user.account_status !== 'Active') return res.status(403).json({ message: 'This account is not active.' });
    db.prepare('INSERT OR IGNORE INTO revoked_tokens (nonce,user_id,revoked_at,expires_at) VALUES (?,?,?,?)').run(t.n, t.u, now(), t.exp);
    return res.json({ token: issueAccessToken(user, t.s0), expiresIn: ACCESS_TTL });
  });

// ================= login =================
v1.post('/auth/login', async (req, res) => {
  const { mobile, otp, faceToken } = req.body || {};
  const want = String((req.body || {}).role || 'patient').toLowerCase();
  const type = ACCOUNT_TYPE[want];
  if (!type) return res.status(400).json({ message: 'Unknown role.' });
  if (!isMobile(mobile)) return res.status(400).json({ message: 'Enter a valid 10-digit mobile number.' });
  const user = userFor(mobile, type);
  // Face sign-in = face scan AND a fresh OTP sent to this number. (OTP alone is the fallback when there is no camera / face.)
  const byFace = !!faceToken && face.peekFaceLogin(faceToken, mobile);
  if (faceToken && !byFace) return res.status(401).json({ message: 'The face check expired. Please scan your face again.' });
  let o;
  if (byFace && !otp && user && Date.now() - Date.parse(user.created_at) < 120000 && otpStore.useProof(mobile)) o = { ok: true }; // account created a moment ago: the OTP was just entered
  else o = checkOtp(mobile, otp, user ? user.user_id : null);
  if (!o.ok) { audit(req, { actor: user && user.user_id, action: 'LOGIN', type: 'user', result: 'Failure', reason: faceToken ? 'face + otp' : 'otp' }); return res.status(o.status).json({ message: o.message }); }
  if (byFace) face.consumeFaceLogin(faceToken, mobile);
  const fail = (status, message) => { audit(req, { actor: user && user.user_id, action: 'LOGIN', type: 'user', ref: user && user.user_id, result: 'Denied', reason: message }); return res.status(status).json({ message }); };

  if (!user && type === 'Patient') {
    try {
      const token = security.serviceToken('ayurveda');
      const lookup = await fetch(
        `http://172.31.5.242:5000/v1/integration/patients/by-mobile/${encodeURIComponent(mobile)}`,
        { headers: { 'X-Service-Token': token }, signal: AbortSignal.timeout(10000) }
      );

      if (lookup.ok) {
        const yogaPatient = await lookup.json();
        return res.status(409).json({
          crossPlatformMatch: true,
          message: 'An existing Yoga patient account was found. Confirm consent to link it with Ayurveda.',
          patient: {
            name: String(yogaPatient.name || ''),
            mobile: String(yogaPatient.mobile || mobile)
          }
        });
      }
    } catch (error) {
      console.error('[Cross-platform] Yoga identity lookup failed:', error.message);
    }
  }

  if (!user) return fail(404, 'No account found for this number and role.');

  if (user.account_status !== 'Active') return fail(403, `This account is ${user.account_status.toLowerCase()}. Contact the administrator.`);

  const statusMsg = (s, kind) => {
    if (['Submitted', 'Under Review', 'Draft'].includes(s)) return 'Your registration is waiting for admin approval.';
    if (s === 'More Information Required') {
      const c = db.prepare(`SELECT decision_reason r FROM verification_cases WHERE subject_reference_id = ? AND subject_type = ? ORDER BY submitted_at DESC LIMIT 1`).get(user.linked_profile_id, kind);
      return `The administrator needs more information: ${c && c.r ? c.r : 'please contact the administrator.'}`;
    }
    if (s === 'Rejected') return 'Your registration was rejected. Contact the administrator.';
    if (s === 'Suspended' || s === 'Expired') return `Your registration is ${s.toLowerCase()}. Contact the administrator.`;
    return null;
  };
  let out;
  if (type === 'Patient') {
    const p = db.prepare('SELECT * FROM patients WHERE patient_id = ?').get(user.linked_profile_id);
    if (!p || !['Active', 'Contact Verified'].includes(p.account_status)) return fail(403, 'This record is not active.');
    let healthId = p.health_id;

    // Reuse Yoga canonical Health ID only with active cross-service consent.
    try {
      const crossConsent = require('./cross-platform-consent');
      const consent = crossConsent.getActiveConsent(db, p.patient_id);

      if (consent && Number(p.mobile_verified) === 1) {
        const token = security.serviceToken('ayurveda');
        const lookup = await fetch(
          `http://172.31.5.242:5000/v1/integration/patients/by-mobile/${encodeURIComponent(mobile)}`,
          { headers: { 'X-Service-Token': token }, signal: AbortSignal.timeout(10000) }
        );

        if (lookup.ok) {
          const yoga = await lookup.json();
          const canonicalHealthId = String(yoga.healthId || '').trim();

          if (String(yoga.mobile || '') === mobile &&
              /^91-\\d{4}-\\d{4}-\\d{4}$/.test(canonicalHealthId)) {
            const collision = db.prepare(
              'SELECT 1 FROM patients WHERE health_id = ? AND patient_id != ?'
            ).get(canonicalHealthId, p.patient_id);

            if (!collision) {
              db.prepare('UPDATE patients SET health_id = ?, updated_at = ? WHERE patient_id = ?')
                .run(canonicalHealthId, now(), p.patient_id);
              healthId = canonicalHealthId;
            }
          }
        }
      }
    } catch (error) {
      console.error('[Cross-Platform] Health ID sync skipped:', error.message);
    }

    out = { role: 'patient', name: p.full_name, healthId };

    // Queue authenticated Ayurveda access without blocking login.
    try {
      const crossConsent = require('./cross-platform-consent');
      const { randomUUID } = require('node:crypto');
      const consent = crossConsent.getActiveConsent(db, p.patient_id);

      if (consent && Number(p.mobile_verified) === 1) {
        const accessedAt = now();

        db.prepare(`
          INSERT INTO cross_platform_login_outbox (
            event_id,
            patient_id,
            service_name,
            service_account_id,
            login_at,
            auth_method,
            consent_id,
            next_retry_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          randomUUID(),
          p.patient_id,
          'ayurveda',
          p.patient_id,
          accessedAt,
          byFace ? 'face + otp' : 'otp',
          consent.consent_id,
          accessedAt
        );
      }
    } catch {
      console.error('[Cross-Platform] Login event queue failed');
    }

  } else if (type === 'Doctor') {
    const d = db.prepare('SELECT * FROM doctors WHERE doctor_id = ?').get(user.linked_profile_id);
    if (!liveDoctor(d)) return fail(403, statusMsg(d && d.profile_status, 'DOCTOR') || 'Not allowed.');
    out = { role: 'practitioner', name: d.full_name, doctorId: d.doctor_code, system: d.ayush_system };
  } else if (type === 'Facility Representative') {
    const f = db.prepare('SELECT * FROM facilities WHERE facility_id = ?').get(user.linked_profile_id);
    if (!f || !['Approved', 'Active'].includes(f.facility_status)) return fail(403, statusMsg(f && f.facility_status, 'FACILITY') || 'Not allowed.');
    out = { role: 'facility', name: f.display_name || f.legal_name, facilityId: f.facility_code };
  } else {
    const a = db.prepare('SELECT * FROM admin_profiles WHERE admin_id = ?').get(user.linked_profile_id);
    if (!a || a.admin_status !== 'Active') return fail(403, 'This staff account is not active.');
    const c = adminCtx(user.user_id);
    out = { role: 'admin', name: a.full_name, adminId: a.admin_code, adminType: c.roles[0] || 'Admin', permissions: [...c.perms] };
  }
  db.prepare('UPDATE user_accounts SET last_login_at = ? WHERE user_id = ?').run(now(), user.user_id);
  audit(req, { actor: user.user_id, action: 'LOGIN', type: 'user', ref: user.user_id, reason: byFace ? 'face + otp' : 'otp' });
  return res.json({ ...out, mobile, method: byFace ? 'face + otp' : 'otp', faceRegistered: !!face.profileFor(mobile), token: issueAccessToken(user), expiresIn: ACCESS_TTL });
});


// Link an OTP-verified Yoga identity to a new, separate Ayurveda patient account.
v1.post('/auth/cross-platform/link', async (req, res) => {
  const b = req.body || {};
  const mobile = String(b.mobile || '');
  if (!isMobile(mobile)) return res.status(400).json({ message: 'Enter a valid mobile number.' });
  if (!(b.consent === true || b.consent === 'true')) {
    return res.status(400).json({ message: 'Please confirm consent to link your Yoga identity.' });
  }

  const otp = checkProof(mobile, b.otp);
  if (!otp.ok) return res.status(otp.status).json({ message: otp.message });

  if (userFor(mobile, 'Patient') || db.prepare(
    'SELECT 1 FROM patients WHERE mobile_number = ?'
  ).get(mobile)) {
    return res.status(409).json({ message: 'An Ayurveda patient account already exists. Please sign in.' });
  }

  let yogaPatient;
  try {
    const token = security.serviceToken('ayurveda');
    const lookup = await fetch(
      `http://172.31.5.242:5000/v1/integration/patients/by-mobile/${encodeURIComponent(mobile)}`,
      { headers: { 'X-Service-Token': token }, signal: AbortSignal.timeout(10000) }
    );
    if (!lookup.ok) return res.status(404).json({ message: 'No matching Yoga patient was found. Please register normally.' });
    yogaPatient = await lookup.json();
  } catch (error) {
    console.error('[Cross-platform] Yoga lookup failed:', error.message);
    return res.status(503).json({ message: 'Yoga identity service is temporarily unavailable. Please retry.' });
  }

  const yogaPatientId = String(yogaPatient.patientId || '');
  if (!crossSync.UUID.test(yogaPatientId) ||
      String(yogaPatient.mobile || '') !== mobile ||
      !String(yogaPatient.name || '').trim()) {
    return res.status(403).json({ message: 'Yoga identity verification failed.' });
  }

  const pid = uuid();
  const uid = uuid();
  const t = now();
  const name = String(yogaPatient.name).trim().slice(0, 150);
  const dob = /^\d{4}-\d{2}-\d{2}$/.test(String(yogaPatient.dob || '')) ? yogaPatient.dob : null;
  const allowedGenders = ['Female', 'Male', 'Non-binary', 'Prefer not to say', 'Other'];
  const gender = allowedGenders.includes(yogaPatient.gender) ? yogaPatient.gender : null;
  const healthId = String(yogaPatient.healthId || '').trim();
  if (!/^91-\d{4}-\d{4}-\d{4}$/.test(healthId)) {
    return res.status(403).json({ message: 'Yoga Health ID is missing or invalid. Account linking stopped.' });
  }

  // Create only the Ayurveda-local account. No Yoga clinical data is copied.
  try {
    db.transaction(() => {
      db.prepare(`
        INSERT INTO patients
          (patient_id,health_id,full_name,date_of_birth,gender,mobile_number,
           mobile_verified,account_status,created_at,updated_at)
        VALUES (?,?,?,?,?,?,1,'Active',?,?)
      `).run(pid, healthId, name, dob, gender, mobile, t, t);

      db.prepare(`
        INSERT INTO user_accounts
          (user_id,mobile_number,account_type,linked_profile_id,created_at)
        VALUES (?,?,'Patient',?,?)
      `).run(uid, mobile, pid, t);

      db.prepare(`
        INSERT INTO consent_records
          (consent_id,user_id,subject_profile_id,purpose,notice_version,
           consent_status,captured_at,capture_method)
        VALUES (?,?,?,'privacy notice and terms','v1','Granted',?,'Web')
      `).run(uuid(), uid, pid, t);

      db.prepare(`
        INSERT INTO consent_records
          (consent_id,user_id,subject_profile_id,purpose,notice_version,
           consent_status,captured_at,capture_method)
        VALUES (?,?,?,'cross-platform linking','v1','Granted',?,'Web')
      `).run(uuid(), uid, pid, t);

      audit(req, { actor: uid, action: 'CREATE', type: 'patient', ref: pid, reason: 'OTP-verified Yoga identity link' });
    })();
  } catch (error) {
    console.error('[Cross-platform] Ayurveda local account creation failed:', error.message);
    return res.status(500).json({ message: 'Could not create the Ayurveda patient account.' });
  }

  try {
    await crossSync.transaction(async client => {
      const identity = await client.query(`
        SELECT patient_id
        FROM cross_platform.patient_identity
        WHERE right(regexp_replace(mobile_number, '[^0-9]', '', 'g'), 10)
          = right(regexp_replace($1, '[^0-9]', '', 'g'), 10)
          AND mobile_verified = TRUE
        FOR UPDATE
      `, [crossSync.normalizeMobile(mobile)]);

      if (identity.rowCount !== 1) throw new Error('VERIFIED_IDENTITY_NOT_FOUND');
      const canonicalId = identity.rows[0].patient_id;

      const yogaMapping = await client.query(`
        SELECT 1 FROM cross_platform.service_accounts
        WHERE patient_id = $1
          AND service_name = 'yoga'
          AND service_account_id = $2
      `, [canonicalId, yogaPatientId]);

      if (yogaMapping.rowCount !== 1) throw new Error('YOGA_MAPPING_MISMATCH');

      const consent = await client.query(`
        SELECT granted, notice_version
        FROM cross_platform.patient_consent
        WHERE patient_id = $1
        FOR UPDATE
      `, [canonicalId]);

      if (!consent.rows[0] ||
          consent.rows[0].granted !== true ||
          consent.rows[0].notice_version !== 'v1') {
        throw new Error('CENTRAL_LINK_CONSENT_MISSING');
      }

      // Reuse the existing Yoga canonical ID. Never call savePatientIdentity here.
      await crossSync.linkServiceAccount(client, {
        patientId: canonicalId,
        serviceName: 'ayurveda',
        serviceAccountId: pid
      });
    });

    if (events && EVENTS && EVENTS.PATIENT_CREATED) {
      events.publish(EVENTS.PATIENT_CREATED, pid, { patientId: pid, healthId, mobile, name });
    }
    void clinical.post('/internal/encounters/ensure', { patientId: pid, healthId }, { timeout: 4000 });

    const user = db.prepare('SELECT * FROM user_accounts WHERE user_id = ?').get(uid);
    audit(req, { actor: uid, action: 'LOGIN', type: 'user', ref: uid, reason: 'OTP + explicit cross-platform link consent' });

    return res.status(201).json({
      role: 'patient',
      name,
      healthId,
      mobile,
      method: 'otp + account link',
      faceRegistered: false,
      token: issueAccessToken(user),
      expiresIn: ACCESS_TTL
    });
  } catch (error) {
    // Compensate the local inserts if central mapping did not complete.
    try {
      db.transaction(() => {
        db.prepare('DELETE FROM consent_records WHERE subject_profile_id = ?').run(pid);
        db.prepare('DELETE FROM user_accounts WHERE user_id = ?').run(uid);
        db.prepare('DELETE FROM patients WHERE patient_id = ?').run(pid);
      })();
    } catch (cleanupError) {
      console.error('[Cross-platform] Local rollback cleanup failed:', cleanupError.message);
    }
    console.error('[Cross-platform] Canonical mapping failed:', error.message);
    return res.status(409).json({ message: 'Account linking could not be completed. No linked Ayurveda account was retained. Please retry.' });
  }
});

// ================= my details (any role) =================
// Face or OTP sign-in returns a signed token; this returns what is stored for that person.
v1.get('/me', authenticate, (req, res) => {
  const user = db.prepare('SELECT * FROM user_accounts WHERE user_id = ?').get(req.user.userId);
  if (!user || user.account_status !== 'Active') return res.status(403).json({ message: 'This account is not active.' });
  const base = { role: face.ROLE_OF[user.account_type], mobile: user.mobile_number, faceRegistered: !!face.profileFor(user.mobile_number), lastLogin: user.last_login_at, otherRoles: db.prepare('SELECT account_type t FROM user_accounts WHERE mobile_number = ? AND user_id != ?').all(user.mobile_number, user.user_id).map((r) => face.ROLE_OF[r.t]) };
  audit(req, { actor: user.user_id, action: 'VIEW', type: 'own details', ref: user.user_id });
  if (user.account_type === 'Patient') {
    const p = db.prepare('SELECT * FROM patients WHERE patient_id = ?').get(user.linked_profile_id);
    return res.json({ ...base, name: p.full_name, code: p.health_id, codeLabel: 'Health Record ID', details: {
      'Date of birth': p.date_of_birth, Gender: p.gender, Email: p.email, Address: p.address_line, City: p.city, State: p.state, Pincode: p.postal_code,
      'Aadhaar (masked)': (db.prepare('SELECT masked_document_number m FROM patient_identity_references WHERE patient_id = ?').get(p.patient_id) || {}).m,
      'ABHA number': (db.prepare('SELECT abha_number a FROM patient_identity_references WHERE patient_id = ?').get(p.patient_id) || {}).a,
      'Emergency contact': (db.prepare('SELECT contact_name || \' (\' || phone_number || \')\' c FROM patient_emergency_contacts WHERE patient_id = ? LIMIT 1').get(p.patient_id) || {}).c,
      'Records saved': (db.prepare("SELECT COUNT(*) c FROM audit_logs WHERE action='RECORD_SAVED' AND entity_reference_id = ?").get(p.patient_id) || {}).c || 0,
    } });
  }
  if (user.account_type === 'Doctor') {
    const d = db.prepare('SELECT * FROM doctors WHERE doctor_id = ?').get(user.linked_profile_id);
    const reg = db.prepare('SELECT * FROM doctor_registrations WHERE doctor_id = ?').get(d.doctor_id) || {};
    const q = db.prepare('SELECT degree_name FROM doctor_qualifications WHERE doctor_id = ?').all(d.doctor_id).map((x) => x.degree_name).join(', ');
    return res.json({ ...base, name: d.full_name, code: d.doctor_code, codeLabel: 'Doctor ID', details: {
      'System of medicine': d.ayush_system, Qualification: q, 'Council registration': reg.registration_number, Council: reg.council_authority, Status: d.profile_status,
      Email: d.professional_email, City: d.city, State: d.state, Languages: d.languages, 'Experience (years)': d.experience_years } });
  }
  if (user.account_type === 'Facility Representative') {
    const f = db.prepare('SELECT * FROM facilities WHERE facility_id = ?').get(user.linked_profile_id);
    const a = db.prepare('SELECT * FROM facility_addresses WHERE facility_id = ?').get(f.facility_id) || {};
    const reg = db.prepare('SELECT * FROM facility_registrations WHERE facility_id = ?').get(f.facility_id) || {};
    return res.json({ ...base, name: f.display_name || f.legal_name, code: f.facility_code, codeLabel: 'Facility ID', details: {
      'Legal name': f.legal_name, Type: f.facility_type, Ownership: f.ownership_type, Licence: reg.registration_number, Status: f.facility_status,
      Address: a.address_line, City: a.city, State: a.state, Email: f.official_email, Phone: f.official_phone,
      Systems: db.prepare('SELECT DISTINCT ayush_system s FROM facility_services WHERE facility_id = ?').all(f.facility_id).map((x) => x.s).join(', ') } });
  }
  const a = db.prepare('SELECT * FROM admin_profiles WHERE admin_id = ?').get(user.linked_profile_id);
  return res.json({ ...base, name: a.full_name, code: a.admin_code, codeLabel: 'Admin ID', details: {
    Role: db.prepare('SELECT r.role_name n FROM user_role_assignments x JOIN roles r ON r.role_id = x.role_id WHERE x.user_id = ?').all(user.user_id).map((x) => x.n).join(', '),
    Designation: a.designation, Department: a.department, 'Official email': a.official_email } });
});


};
