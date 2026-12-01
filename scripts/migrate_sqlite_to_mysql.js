require('dotenv').config({ quiet: true });

const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const mysql = require('mysql2/promise');

const sourcePath = path.resolve(__dirname, '..', 'confessions.db');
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
  const urlString = process.env.MYSQL_URL || process.env.DATABASE_URL;
  const useSsl = process.env.DB_SSL === '1' || process.env.DB_SSL === 'true';

  if (urlString) {
    const url = new URL(urlString);
    if (url.protocol !== 'mysql:') {
      throw new Error('Database URL must use the mysql:// scheme.');
    }

    return {
      host: url.hostname,
      port: Number(url.port || 3306),
      user: decodeURIComponent(url.username || ''),
      password: decodeURIComponent(url.password || ''),
      database: decodeURIComponent(url.pathname.replace(/^\//, '')),
      ssl: useSsl ? { rejectUnauthorized: false } : undefined
    };
  }

  const config = {
    host: process.env.MYSQLHOST,
    port: Number(process.env.MYSQLPORT || 3306),
    user: process.env.MYSQLUSER,
    password: process.env.MYSQLPASSWORD,
    database: process.env.MYSQLDATABASE,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined
  };

  if (!config.host || !config.user || !config.password || !config.database) {
    throw new Error('Set MYSQL_URL or MYSQLHOST/MYSQLPORT/MYSQLUSER/MYSQLPASSWORD/MYSQLDATABASE.');
  }
  return config;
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
      console.log('After configuring Railway MySQL, run: npm run migrate:sqlite -- --confirm');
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

    const target = await mysql.createConnection(getTargetConfig());
    try {
      await target.query(`CREATE TABLE IF NOT EXISTS confessions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        message TEXT NOT NULL,
        sentiment VARCHAR(50),
        sentimentScore FLOAT,
        topic VARCHAR(100),
        summary TEXT,
        recipient VARCHAR(255),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`);

      await target.beginTransaction();
      try {
        const [existing] = await target.query(
          'SELECT COUNT(*) AS count FROM confessions WHERE id IN (?)',
          [rows.map(row => row.id)]
        );
        if (Number(existing[0].count) > 0) {
          throw new Error('The target database already contains one or more source IDs; no rows were changed.');
        }

        const insert = `INSERT INTO confessions
          (id, message, sentiment, sentimentScore, topic, summary, recipient, created_at)
          VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`;
        for (const row of rows) {
          await target.execute(insert, [
            row.id,
            row.message,
            row.sentiment,
            row.sentimentScore,
            row.topic,
            row.summary,
            row.created_at
          ]);
        }
        await target.commit();
      } catch (error) {
        await target.rollback();
        throw error;
      }

      console.log(`Migration complete: copied ${rows.length} records to MySQL.`);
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
  console.error('SQLite-to-MySQL migration failed:', error.message);
  process.exitCode = 1;
});
