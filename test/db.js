// Each test run gets its own throwaway database on the server in TEST_DATABASE_URL.
const { Client } = require('pg');
const ADMIN = process.env.TEST_DATABASE_URL || 'postgres://postgres:pg@127.0.0.1:5432/postgres';
async function sql(url, text) { const c = new Client({ connectionString: url }); await c.connect(); try { return await c.query(text); } finally { await c.end(); } }
const name = `bmm_test_${process.pid}`;
const url = Object.assign(new URL(ADMIN), { pathname: '/' + name }).href;
module.exports = { url, create: () => sql(ADMIN, `CREATE DATABASE ${name}`), drop: () => sql(ADMIN, `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`), query: (text) => sql(url, text) };
