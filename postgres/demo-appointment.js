async function saveDemoAppointment() {
  if (process.env.SUPABASE_DEMO_SYNC !== 'true') return false;

  try {
    const { pool } = require('./pool');

    await pool.query(
      `INSERT INTO ayush_demo.appointments
       (patient_name, system_of_medicine, status)
       VALUES ($1, $2, $3)`,
      ['Demo Patient', 'Ayurveda', 'Booked']
    );

    console.log('[supabase] Demo appointment saved');
    return true;
  } catch (err) {
    console.error('[supabase] Appointment sync failed:',
      err.code || 'UNKNOWN');
    return false;
  }
}

module.exports = { saveDemoAppointment };
