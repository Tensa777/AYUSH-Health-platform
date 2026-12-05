async function saveDemoRegistration() {
  if (process.env.SUPABASE_DEMO_SYNC !== 'true') {
    return false;
  }

  try {
    const { pool } = require('./pool');

    await pool.query(
      `INSERT INTO ayush_demo.patients
       (patient_name, system_of_medicine)
       VALUES ($1, $2)`,
      ['Website Demo Patient', 'Ayurveda']
    );

    console.log('[supabase] Demo registration saved');
    return true;
  } catch (err) {
    console.error('[supabase] Demo sync failed:', err.code || 'UNKNOWN');
    return false;
  }
}

module.exports = { saveDemoRegistration };
