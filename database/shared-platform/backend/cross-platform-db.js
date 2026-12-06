'use strict';

const fs = require('node:fs');
const { Pool } = require('pg');

let pool;

function getPool() {
    if (pool) return pool;

    const connectionString =
        process.env.CROSS_PLATFORM_BACKEND_DATABASE_URL;

    if (!connectionString) {
        throw new Error('Cross-Platform database not configured');
    }

    const url = new URL(connectionString);
    url.searchParams.delete('sslmode');

    pool = new Pool({
        connectionString: url.toString(),
        ssl: {
            ca: fs.readFileSync(
                (process.env.CROSS_PLATFORM_CA_PATH ||
                '/home/ubuntu/ayush-cross-platform-ca.crt'),
                'utf8'
            ),
            rejectUnauthorized: true
        },
        max: 3,
        connectionTimeoutMillis: 5000,
        idleTimeoutMillis: 30000,
        statement_timeout: 5000
    });

    pool.on('error', (err) => {
        console.error(
            '[Cross-Platform] Pool error:',
            err.code || err.name
        );
    });

    return pool;
}

async function query(text, params = []) {
    return getPool().query(text, params);
}

async function close() {
    if (pool) {
        const current = pool;
        pool = undefined;
        await current.end();
    }
}

module.exports = { getPool, query, close };
