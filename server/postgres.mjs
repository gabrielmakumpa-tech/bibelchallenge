import { neon } from '@neondatabase/serverless';

// Keep the application's parameterized SQL interface shared with self-hosted SQLite.
export function openPostgres(connectionString, options = {}) {
  const sql = neon(connectionString,{fullResults:true,...options});
  function query(statement) {
    let index = 0;
    const text = statement.sql.replace(/\?/g,() => '$' + ++index);
    return sql.query(text,statement.values);
  }
  function normalize(result) {
    const integerColumns = result.fields.filter(field => field.dataTypeID === 20).map(field => field.name);
    for (const row of result.rows) for (const column of integerColumns) if (row[column] !== null) row[column] = Number(row[column]);
    return {results:result.rows};
  }
  return {
    prepare(text) {
      const statement = {
        sql:text, values:[],
        bind(...values) { this.values = values; return this; },
        async first() { return normalize(await query(this)).results[0] || null; },
        async all() { return normalize(await query(this)); },
        async run() { return normalize(await query(this)); }
      };
      return statement;
    },
    async batch(statements) {
      const results = await sql.transaction(statements.map(query));
      return results.map(normalize);
    }
  };
}
