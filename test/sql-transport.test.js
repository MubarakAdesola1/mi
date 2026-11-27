const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createSqlTransport } = require('../src/db');
const { safeUrl } = require('../src/validation');

function transport(responses) {
  const requests = [];
  const httpsClient = { request(options, callback) {
    const req = new EventEmitter();
    const entry = { options }; requests.push(entry);
    req.write = body => { entry.body = JSON.parse(body); };
    req.end = () => queueMicrotask(() => {
      const response = responses.shift();
      const res = new EventEmitter(); res.statusCode = response.status || 200;
      callback(res); res.emit('data', JSON.stringify(response.body)); res.emit('end');
    });
    return req;
  } };
  return { requests, sql: createSqlTransport({ connectionString: 'postgresql://fixture:fixture@database-pooler.test/fixture', httpsClient }) };
}
const result = { fields: [{ name: 'id', dataTypeID: 23 }, { name: 'published', dataTypeID: 16 }, { name: 'content', dataTypeID: 25 }], rows: [['123', 't', null]], rowCount: 1 };

test('Neon transport parses typed array results and retains parameterized values', async () => {
  const { sql, requests } = transport([{ body: result }]);
  const response = await sql.query('SELECT $1', ["Reader's text"]);
  assert.deepEqual(response.rows, [{ id: 123, published: true, content: null }]);
  assert.equal(requests[0].options.hostname, 'database.test');
  assert.equal(requests[0].options.headers['Neon-Array-Mode'], 'true');
  assert.equal(requests[0].options.headers['Neon-Raw-Text-Output'], 'true');
  assert.deepEqual(requests[0].body.params, ["Reader's text"]);
});
test('Neon transactions batch every statement with serializable isolation and retry serialization conflicts', async () => {
  const { sql, requests } = transport([{ status: 400, body: { code: '40001', message: 'retry' } }, { body: { results: [result, result] } }]);
  const statements = ['SELECT 1', { text: 'SELECT $1', params: [2] }];
  const response = await sql.transaction(statements);
  assert.equal(response.length, 2);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0].body, { queries: [{ query: 'SELECT 1', params: [] }, { query: 'SELECT $1', params: [2] }] });
  assert.equal(requests[0].options.headers['Neon-Batch-Isolation-Level'], 'Serializable');
  assert.deepEqual(response[1].rows[0], { id: 123, published: true, content: null });
});
test('database errors preserve safe error codes without exposing server error details', async () => {
  const { sql } = transport([{ status: 400, body: { code: '23503', message: 'sensitive detail' } }]);
  await assert.rejects(sql.query('SELECT 1'), error => error.code === '23503' && !error.message.includes('sensitive detail'));
});
test('local cover paths resolve from every page alias and unsafe URL schemes are rejected', () => {
  assert.equal(safeUrl('assets/img/maryam-avatar.jpg'), '/assets/img/maryam-avatar.jpg');
  assert.equal(safeUrl('/assets/img/maryam-avatar.jpg'), '/assets/img/maryam-avatar.jpg');
  assert.equal(safeUrl('https://example.com/cover.jpg'), 'https://example.com/cover.jpg');
  for (const url of ['javascript:alert(1)', 'data:text/html,payload', '//attacker.test/image', 'assets/../private']) assert.throws(() => safeUrl(url));
});
