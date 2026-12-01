// MySQL confession database setup
const mysql = require('mysql2');

const isProduction = process.env.NODE_ENV === 'production';
const useSsl = process.env.DB_SSL === '1' || process.env.DB_SSL === 'true';
const databaseUrl = process.env.MYSQL_URL || process.env.DATABASE_URL;

function createConfigFromUrl(urlString) {
  const url = new URL(urlString);
  if (url.protocol !== 'mysql:') {
    throw new Error('Database URL must use the mysql:// scheme.');
  }

  return {
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username || ''),
    password: decodeURIComponent(url.password || ''),
    database: (url.pathname || '').replace(/^\//, '') || 'confessiondb',
    ssl: useSsl ? { rejectUnauthorized: false } : undefined
  };
}

const localDbConfig = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || 'confessiondb'
};

const railwayDbConfig = {
  host: process.env.MYSQLHOST,
  port: Number(process.env.MYSQLPORT || 3306),
  user: process.env.MYSQLUSER,
  password: process.env.MYSQLPASSWORD,
  database: process.env.MYSQLDATABASE,
  ssl: useSsl ? { rejectUnauthorized: false } : undefined
};

const connectionConfig = databaseUrl
  ? createConfigFromUrl(databaseUrl)
  : (isProduction ? railwayDbConfig : localDbConfig);

if (
  !connectionConfig.host ||
  !connectionConfig.user ||
  !connectionConfig.database ||
  typeof connectionConfig.password !== 'string' ||
  (isProduction && !connectionConfig.password)
) {
  throw new Error(
    isProduction
      ? 'Missing production MySQL configuration. Set MYSQL_URL or MYSQLHOST/MYSQLPORT/MYSQLUSER/MYSQLPASSWORD/MYSQLDATABASE.'
      : 'Missing local MySQL configuration. Set DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME.'
  );
}

const db = mysql.createPool(connectionConfig);

// Create a table named `confessions` with the columns the server expects.
// Note: server.js inserts into `confessions` and includes a `recipient` column.
const createTable = `CREATE TABLE IF NOT EXISTS confessions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  message TEXT NOT NULL,
  sentiment VARCHAR(50),
  sentimentScore FLOAT,
  topic VARCHAR(100),
  summary TEXT,
  recipient VARCHAR(255),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
)`;

db.query(createTable, (err) => {
  if (err) {
    console.error('Failed to create confessions table:', err);
  } else {
    console.log('Connected to MySQL database and ensured confessions table exists.');
  }
});

module.exports = db;
