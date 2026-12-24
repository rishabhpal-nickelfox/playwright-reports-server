import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';

// The database path and auth mode are read at import time.
const dataFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'junit-upload-'));
process.env.DATA_FOLDER = dataFolder;
process.env.API_TOKEN = 'junit-upload-root-token';

const { default: Fastify } = await import('fastify');
const { default: cookie } = await import('@fastify/cookie');
const { default: multipart } = await import('@fastify/multipart');
const { closeDatabase, getDatabase } = await import('../lib/service/db/db.js');
const { getKysely } = await import('../lib/service/db/kysely.js');
const { migrateToLatest } = await import('../lib/service/db/migrations/index.js');
const { usersDb } = await import('../lib/service/db/index.js');
const { createSession } = await import('../lib/auth/sessions.js');
const { initStorage } = await import('../lib/storage/index.js');
const { registerReportRoutes } = await import('./reports.js');
const { registerServeRoutes } = await import('./serve.js');

const now = new Date().toISOString();
let app: FastifyInstance;
let member: Record<string, string>;
let readonly: Record<string, string>;

function signIn(id: string, role: 'member' | 'readonly'): Record<string, string> {
  usersDb.createUser({
    id,
    username: id,
    passwordHash: null,
    role,
    createdAt: now,
    updatedAt: now,
    createdBy: null,
  });
  const { token } = createSession({ userId: id, role });
  return { cookie: `pwrs_session=${token}; pwrs_csrf=csrf`, 'x-csrf-token': 'csrf' };
}

const xml = (timestamp: string, body: string) =>
  `<testsuite name="cart" timestamp="${timestamp}"><testcase classname="Cart" name="adds" time="0.5">${body}</testcase></testsuite>`;

async function upload(files: string[], metadata: string | object = {}, headers = member) {
  const form = new FormData();
  for (const file of files) form.append('files', new Blob([file]), 'junit.xml');
  // Sent last on purpose: clients should not have to care about the order.
  form.append('metadata', typeof metadata === 'string' ? metadata : JSON.stringify(metadata));
  const encoded = new Response(form);
  return app.inject({
    method: 'POST',
    url: '/api/report/upload/junit',
    headers: { ...headers, 'content-type': encoded.headers.get('content-type') ?? '' },
    payload: Buffer.from(await encoded.arrayBuffer()),
  });
}

const get = (url: string) => app.inject({ url, headers: member });
const reportCount = () =>
  (getDatabase().prepare('SELECT COUNT(*) AS n FROM reports').get() as { n: number }).n;

describe('JUnit upload', () => {
  before(async () => {
    await migrateToLatest(getKysely());
    await initStorage();
    app = Fastify();
    await app.register(cookie);
    await app.register(multipart, { limits: { fileSize: 0, files: 1 } });
    await registerReportRoutes(app);
    await registerServeRoutes(app);
    member = signIn('member', 'member');
    readonly = signIn('viewer', 'readonly');
  });

  after(async () => {
    await app.close();
    closeDatabase();
    fs.rmSync(dataFolder, { recursive: true, force: true });
  });

  it('stores several files as one report with its failure details', async () => {
    const response = await upload(
      [
        xml('2026-01-01T00:00:00Z', '<failure message="expected 1">at Cart</failure>'),
        '<testsuite name="other"><testcase classname="Other" name="works"/></testsuite>',
      ],
      { project: 'shop', title: 'Nightly', branch: 'main', stats: 'ignored', reportID: 'ignored' }
    );
    assert.equal(response.statusCode, 200, response.body);
    const { reportId, stats } = response.json();
    assert.equal(stats.total, 2);
    assert.equal(stats.unexpected, 1);

    const report = (await get(`/api/report/${reportId}`)).json();
    assert.equal(report.project, 'shop');
    assert.equal(report.title, 'Nightly');
    assert.equal(report.branch, 'main');
    assert.equal(report.sourceFormat, 'junit');
    assert.equal(report.reportUrl, null);
    assert.equal(report.createdAt, '2026-01-01T00:00:00.000Z');
    assert.equal(report.files.length, 2);

    const failed = report.files
      .flatMap((file: { tests: Array<{ testId: string; outcome: string }> }) => file.tests)
      .find((test: { outcome: string }) => test.outcome === 'unexpected');
    const failure = (await get(`/api/report/${reportId}/test/${failed.testId}/failure`)).json();
    assert.equal(failure.data.message, 'expected 1\nat Cart');
    assert.equal(failure.data.sourceFormat, 'junit');
    assert.deepEqual(failure.data.attachments, []);

    const served = await get(`/api/serve/${reportId}/index.html`);
    assert.equal(served.statusCode, 404);
    assert.match(served.body, /JUnit/);
  });

  it('continues the history of a test across uploads', async () => {
    await upload([xml('2026-02-01T00:00:00Z', '')], { project: 'history' });
    await upload([xml('2026-02-02T00:00:00Z', '<failure/>')], { project: 'history' });
    const rows = getDatabase()
      .prepare(`SELECT outcome FROM test_runs WHERE project = 'history' ORDER BY createdAt`)
      .all();
    assert.deepEqual(rows, [{ outcome: 'expected' }, { outcome: 'unexpected' }]);
    const tests = getDatabase().prepare(`SELECT * FROM tests WHERE project = 'history'`).all();
    assert.equal(tests.length, 1);
  });

  it('refuses bad uploads without storing anything', async () => {
    const before = reportCount();
    const good = xml('2026-01-01T00:00:00Z', '');
    assert.equal((await upload([])).statusCode, 400);
    assert.equal((await upload([good, '<testsuite>'])).statusCode, 400);
    assert.equal((await upload([good], '{')).statusCode, 400);
    assert.equal((await upload([good], { project: 7 })).statusCode, 400);
    assert.equal((await upload([good.padEnd(33 * 1024 * 1024)])).statusCode, 413);
    assert.equal(reportCount(), before);
  });

  it('needs permission to upload reports', async () => {
    const good = xml('2026-01-01T00:00:00Z', '');
    assert.equal((await upload([good], {}, readonly)).statusCode, 403);
  });

  it('can be deleted like any other report', async () => {
    const { reportId } = (await upload([xml('2026-03-01T00:00:00Z', '')])).json();
    const deleted = await app.inject({
      method: 'DELETE',
      url: '/api/report/delete',
      headers: member,
      payload: { reportsIds: [reportId] },
    });
    assert.equal(deleted.statusCode, 200, deleted.body);
    assert.notEqual((await get(`/api/report/${reportId}`)).statusCode, 200);
  });
});
