const { Pool, types } = require('pg');
const { toPostgresSql, toCallbackRows } = require('./postgres_db_compat');

types.setTypeParser(types.builtins.INT8, value => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : value;
});

const useSsl = process.env.DB_SSL === '1' || process.env.DB_SSL === 'true';
const databaseUrl = process.env.DATABASE_URL;

function createConfigFromUrl(urlString) {
  const url = new URL(urlString);
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('Database URL must use the postgres:// or postgresql:// scheme.');
  }

  const config = { connectionString: urlString };
  if (useSsl) config.ssl = { rejectUnauthorized: false };
  return config;
}

const connectionConfig = databaseUrl
  ? createConfigFromUrl(databaseUrl)
  : {
      host: process.env.PGHOST,
      port: Number(process.env.PGPORT || 5432),
      user: process.env.PGUSER,
      password: process.env.PGPASSWORD,
      database: process.env.PGDATABASE || 'confessiondb',
      ssl: useSsl ? { rejectUnauthorized: false } : undefined
    };

if (!databaseUrl && (!connectionConfig.host || !connectionConfig.user || !connectionConfig.password)) {
  throw new Error(
    'Missing PostgreSQL configuration. Set DATABASE_URL or PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE.'
  );
}

const databaseName = databaseUrl
  ? decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, ''))
  : connectionConfig.database;
if (!databaseName) {
  throw new Error('PostgreSQL database name is missing from DATABASE_URL or PGDATABASE.');
}
const pool = new Pool({ ...connectionConfig, max: 10 });

const ready = pool.query(`CREATE TABLE IF NOT EXISTS confessions (
  id SERIAL PRIMARY KEY,
  message TEXT NOT NULL,
  sentiment VARCHAR(50),
  "sentimentScore" REAL,
  topic VARCHAR(100),
  summary TEXT,
  recipient VARCHAR(255),
  lang VARCHAR(8) DEFAULT 'en',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
)`)
  .then(() => pool.query('ALTER TABLE confessions ADD COLUMN IF NOT EXISTS recipient VARCHAR(255)'))
  .then(() => pool.query('ALTER TABLE confessions ADD COLUMN IF NOT EXISTS lang VARCHAR(8) DEFAULT \'en\''))
  .then(() => {
    console.log('Connected to PostgreSQL database and ensured confessions table exists.');
  });

function query(sql, params, callback) {
  if (typeof params === 'function') {
    callback = params;
    params = [];
  }

  const resultPromise = ready.then(() =>
    pool.query(toPostgresSql(sql), params || [])
  ).then(toCallbackRows);

  if (typeof callback === 'function') {
    resultPromise.then(
      rows => callback(null, rows),
      error => callback(error)
    );
    return;
  }

  return resultPromise;
}

module.exports = {
  query,
  end: () => pool.end(),
  ready,
  config: { database: databaseName }
};
