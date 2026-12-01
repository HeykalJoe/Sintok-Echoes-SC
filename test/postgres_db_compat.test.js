const assert = require('node:assert/strict');
const test = require('node:test');
const { toCallbackRows, toPostgresSql } = require('../postgres_db_compat');

test('converts positional placeholders to PostgreSQL syntax', () => {
  assert.equal(
    toPostgresSql('SELECT * FROM confessions WHERE id = ? AND sentiment = ?'),
    'SELECT * FROM confessions WHERE id = $1 AND sentiment = $2'
  );
});

test('preserves rows and exposes affected-row and insert-id metadata', () => {
  const rows = toCallbackRows({ rows: [{ id: 17 }], rowCount: 1 });

  assert.deepEqual(rows, [{ id: 17 }]);
  assert.equal(rows.affectedRows, 1);
  assert.equal(rows.insertId, 17);
  assert.deepEqual(Object.keys(rows), ['0']);
});

test('does not invent an insert ID when no row was returned', () => {
  const rows = toCallbackRows({ rows: [], rowCount: 0 });

  assert.equal(rows.affectedRows, 0);
  assert.equal(rows.insertId, undefined);
});
