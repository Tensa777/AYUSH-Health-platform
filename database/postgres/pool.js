const fs = require('fs');
const { Pool } = require('pg');

const connectionString =
  process.env.SUPABASE_DATABASE_URL ||
  process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('PostgreSQL connection URL is missing.');
}

const pool = new Pool({
  connectionString,
  ssl: {
    ca: fs.readFileSync('/home/ubuntu/prod-ca-2021.crt', 'utf8'),
    rejectUnauthorized: true
  },
  max: Number(process.env.PG_POOL_MAX || 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  application_name: 'ayush-platform'
});

pool.on('error', (err) => {
  console.error('[postgres] idle client error:', err.message);
});

async function healthcheck() {
  const { rows } = await pool.query(
    'SELECT current_database() AS database, current_schema() AS schema, NOW() AS server_time'
  );
  return rows[0];
}

async function close() {
  await pool.end();
}

module.exports = { pool, healthcheck, close };
