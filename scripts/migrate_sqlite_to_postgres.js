require('dotenv').config({ quiet: true });

const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { Client, types } = require('pg');

types.setTypeParser(types.builtins.INT8, value => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : value;
});

const sourcePath = path.resolve(
  process.env.SQLITE_SOURCE_PATH || path.resolve(__dirname, '..', 'confessions.db')
);
const confirmed = process.argv.includes('--confirm');
const unexpectedArgs = process.argv.slice(2).filter(arg => arg !== '--confirm');

function openSource() {
  return new Promise((resolve, reject) => {
    const source = new sqlite3.Database(sourcePath, sqlite3.OPEN_READONLY, error => {
      if (error) return reject(error);
      resolve(source);
    });
  });
}

function querySource(source, sql, params = []) {
  return new Promise((resolve, reject) => {
    source.all(sql, params, (error, rows) => {
      if (error) return reject(error);
      resolve(rows);
    });
  });
}

function getTargetConfig() {
  const databaseUrl = process.env.DATABASE_URL;
  const useSsl = process.env.DB_SSL === '1' || process.env.DB_SSL === 'true';

  if (databaseUrl) {
    const url = new URL(databaseUrl);
    if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
      throw new Error('DATABASE_URL must use the postgres:// or postgresql:// scheme.');
    }

    const config = { connectionString: databaseUrl };
    if (useSsl) config.ssl = { rejectUnauthorized: false };
    return config;
  }

  const config = {
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || 'confessiondb',
    ssl: useSsl ? { rejectUnauthorized: false } : undefined
  };

  if (!config.host || !config.user || !config.password) {
    throw new Error('Set DATABASE_URL or PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE.');
  }
  return config;
}

async function ensureTargetSchema(target) {
  await target.query(`CREATE TABLE IF NOT EXISTS confessions (
    id SERIAL PRIMARY KEY,
    message TEXT NOT NULL,
    sentiment VARCHAR(50),
    "sentimentScore" REAL,
    topic VARCHAR(100),
    summary TEXT,
    recipient VARCHAR(255),
    lang VARCHAR(8) DEFAULT 'en',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`);
  await target.query('ALTER TABLE confessions ADD COLUMN IF NOT EXISTS recipient VARCHAR(255)');
  await target.query("ALTER TABLE confessions ADD COLUMN IF NOT EXISTS lang VARCHAR(8) DEFAULT 'en'");
}

async function main() {
  if (unexpectedArgs.length) {
    throw new Error('Usage: npm run migrate:sqlite [-- --confirm]');
  }

  const source = await openSource();
  try {
    const columns = await querySource(source, 'PRAGMA table_info(confessions)');
    const requiredColumns = ['id', 'message', 'sentiment', 'sentimentScore', 'topic', 'summary', 'created_at'];
    const columnNames = new Set(columns.map(column => column.name));
    const missingColumns = requiredColumns.filter(column => !columnNames.has(column));
    if (missingColumns.length) {
      throw new Error(`SQLite confessions table is missing required columns: ${missingColumns.join(', ')}`);
    }

    const [{ count }] = await querySource(source, 'SELECT COUNT(*) AS count FROM confessions');
    if (!confirmed) {
      console.log(`Dry run: found ${count} source records. No records were copied.`);
      console.log('After configuring the PostgreSQL target, run: npm run migrate:sqlite -- --confirm');
      return;
    }

    const rows = await querySource(
      source,
      'SELECT id, message, sentiment, sentimentScore, topic, summary, created_at FROM confessions ORDER BY id'
    );
    if (rows.length === 0) {
      console.log('The local database has no records to migrate.');
      return;
    }

    const target = new Client(getTargetConfig());
    await target.connect();
    try {
      await ensureTargetSchema(target);
      await target.query('BEGIN');
      try {
        const existing = await target.query(
          'SELECT id FROM confessions WHERE id = ANY($1::int[]) LIMIT 1',
          [rows.map(row => row.id)]
        );
        if (existing.rowCount > 0) {
          throw new Error('The target database already contains one or more source IDs; no rows were changed.');
        }

        const insert = `INSERT INTO confessions
          (id, message, sentiment, "sentimentScore", topic, summary, recipient, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, NULL, $7)`;
        for (const row of rows) {
          await target.query(insert, [
            row.id,
            row.message,
            row.sentiment,
            row.sentimentScore,
            row.topic,
            row.summary,
            row.created_at
          ]);
        }

        await target.query(
          `SELECT setval(
            pg_get_serial_sequence('confessions', 'id'),
            COALESCE((SELECT MAX(id) FROM confessions), 1),
            EXISTS (SELECT 1 FROM confessions)
          )`
        );
        await target.query('COMMIT');
      } catch (error) {
        await target.query('ROLLBACK');
        throw error;
      }

      console.log(`Migration complete: copied ${rows.length} records to PostgreSQL.`);
    } finally {
      await target.end();
    }
  } finally {
    await new Promise((resolve, reject) => {
      source.close(error => error ? reject(error) : resolve());
    });
  }
}

main().catch(error => {
  console.error('SQLite-to-PostgreSQL migration failed:', error.message);
  process.exitCode = 1;
});
