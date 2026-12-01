// One-off script to add `recipient` column to `confessions` if it doesn't exist.
// Usage: node scripts/add_recipient_column.js

const db = require('../db');

function closeAndExit(code=0) {
  try { db.end && db.end(); } catch(e){}
  process.exit(code);
}

const alterSql = 'ALTER TABLE confessions ADD COLUMN IF NOT EXISTS recipient VARCHAR(255) DEFAULT NULL';
db.query(alterSql, (err) => {
  if (err) {
    console.error('Failed to ensure recipient column:', err);
    return closeAndExit(2);
  }
  console.log('Recipient column is ready.');
  return closeAndExit(0);
});
