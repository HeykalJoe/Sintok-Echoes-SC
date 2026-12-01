function toPostgresSql(sql) {
  let parameterIndex = 0;
  return sql.replace(/\?/g, () => `$${++parameterIndex}`);
}

function toCallbackRows(result) {
  const rows = result.rows;
  Object.defineProperties(rows, {
    affectedRows: { value: result.rowCount },
    insertId: { value: rows.length > 0 ? rows[0].id : undefined }
  });
  return rows;
}

module.exports = { toPostgresSql, toCallbackRows };
