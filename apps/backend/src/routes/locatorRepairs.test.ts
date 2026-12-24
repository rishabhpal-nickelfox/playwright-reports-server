import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';

// The database path and auth mode are read at import time.
const dataFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'locator-repairs-'));
process.env.DATA_FOLDER = dataFolder;
process.env.API_TOKEN = 'locator-repairs-root-token';

const { default: Fastify } = await import('fastify');
const { default: cookie } = await import('@fastify/cookie');
const { closeDatabase, getDatabase } = await import('../lib/service/db/db.js');
const { getKysely } = await import('../lib/service/db/kysely.js');
const { migrateToLatest } = await import('../lib/service/db/migrations/index.js');
const { locatorRepairsDb, usersDb } = await import('../lib/service/db/index.js');
const { mintApiKey } = await import('../lib/auth/apiKeys.js');
const { createSession } = await import('../lib/auth/sessions.js');
const { registerLocatorRepairRoutes } = await import('./locatorRepairs.js');

const ID = '3f0c1f7e-6d0b-4c53-9d0e-0d6a3c1b2a10';
const PATCH = '--- a/login.spec.ts\n+++ b/login.spec.ts\n';
const now = new Date().toISOString();

let app: FastifyInstance;
let apiKey: string;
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

function insertRepair(patch: string | null = PATCH) {
  return locatorRepairsDb.insertIfAbsent({
    id: ID,
    testId: 't1',
    fileId: 'f1',
    project: 'web',
    reportId: 'r1',
    baselineReportId: 'r0',
    originalLocator: "getByTestId('sign-in')",
    proposedLocator: "getByTestId('login')",
    confidence: 'high',
    evidence: [{ signal: 'role', before: 'button', after: 'button', matches: true }],
    limitations: ['Run the test before merging.'],
    patch,
    createdAt: now,
  });
}

const decide = (headers: Record<string, string>, payload: object) =>
  app.inject({ method: 'POST', url: `/api/locator-repairs/${ID}/decision`, headers, payload });
const exportPatch = () =>
  app.inject({ url: `/api/locator-repairs/${ID}/patch`, headers: readonly });

describe('locator repair routes', () => {
  before(async () => {
    await migrateToLatest(getKysely());
    const db = getDatabase();
    db.prepare(
      `INSERT INTO reports (reportID, project, createdAt, reportUrl, sizeBytes, metadata)
       VALUES ('r1', 'web', ?, '', 0, '{}')`
    ).run(now);
    db.prepare(
      `INSERT INTO tests (testId, fileId, filePath, project, title, createdAt)
       VALUES ('t1', 'f1', 'login.spec.ts', 'web', 'signs in', ?)`
    ).run(now);
    member = signIn('member-1', 'member');
    readonly = signIn('readonly-1', 'readonly');
    apiKey = mintApiKey({
      label: 'ci',
      scopes: ['cli'],
      capability: 'content',
      ownerUserId: 'member-1',
      createdBy: 'member-1',
    }).key;
    app = Fastify();
    await app.register(cookie);
    await registerLocatorRepairRoutes(app);
  });

  after(async () => {
    await app.close();
    closeDatabase();
    fs.rmSync(dataFolder, { recursive: true });
  });

  beforeEach(() => {
    getDatabase().prepare('DELETE FROM locator_repairs').run();
    insertRepair();
  });

  it('exports a patch only after a signed-in reviewer approves it', async () => {
    assert.equal((await exportPatch()).statusCode, 409);

    const approved = await decide(member, { decision: 'approved', note: 'Ran it locally' });
    assert.equal(approved.statusCode, 200);
    assert.equal(approved.json().data.decidedBy, 'member-1');
    assert.equal(approved.json().data.decidedByName, 'member-1');
    assert.equal(approved.json().data.decisionNote, 'Ran it locally');

    const patch = await exportPatch();
    assert.equal(patch.statusCode, 200);
    assert.equal(patch.body, PATCH);
  });

  it('keeps rejected repairs unexportable and decisions final', async () => {
    assert.equal((await decide(member, { decision: 'rejected' })).statusCode, 200);
    assert.equal((await exportPatch()).statusCode, 409);
    assert.equal((await decide(member, { decision: 'approved' })).statusCode, 409);
    assert.equal(locatorRepairsDb.getById(ID)?.status, 'rejected');
  });

  it('refuses decisions from API keys, read-only users and anonymous callers', async () => {
    const key = { authorization: `Bearer ${apiKey}` };
    const readable = await app.inject({ url: `/api/locator-repairs/${ID}`, headers: key });
    assert.equal(readable.statusCode, 200);
    assert.equal((await decide(key, { decision: 'approved' })).statusCode, 403);
    assert.equal((await decide(readonly, { decision: 'approved' })).statusCode, 403);
    assert.equal((await decide({}, { decision: 'approved' })).statusCode, 401);
    assert.equal(locatorRepairsDb.getById(ID)?.status, 'pending');
  });

  it('lists repairs with test titles and a total for the active filter', async () => {
    const list = async (query: string) =>
      (await app.inject({ url: `/api/locator-repairs?${query}`, headers: readonly })).json();
    const pending = await list('status=pending&project=web');
    assert.equal(pending.total, 1);
    assert.equal(pending.data[0].testTitle, 'signs in');
    assert.equal(pending.data[0].decidedByName, null);
    assert.deepEqual(await list('status=approved'), { success: true, data: [], total: 0 });
    assert.equal((await list('offset=5')).total, 1);
  });

  it('rejects invalid input and unknown ids', async () => {
    assert.equal((await decide(member, { decision: 'merged' })).statusCode, 400);
    const missing = `/api/locator-repairs/${ID.replace('3f0c', '0000')}`;
    assert.equal((await app.inject({ url: missing, headers: member })).statusCode, 404);
    const noRun = await app.inject({
      method: 'POST',
      url: '/api/test/t1/locator-repairs',
      headers: member,
      payload: { reportId: 'nope' },
    });
    assert.equal(noRun.statusCode, 404);
  });

  it('does not overwrite a reviewed repair when the run is analyzed again', async () => {
    await decide(member, { decision: 'approved' });
    const again = insertRepair('--- a/other\n');
    assert.equal(again.created, false);
    assert.equal(again.repair.status, 'approved');
    assert.equal(again.repair.patch, PATCH);
  });

  it('deletes repairs together with their report', () => {
    const db = getDatabase();
    db.exec('BEGIN');
    db.prepare(`DELETE FROM reports WHERE reportID = 'r1'`).run();
    assert.equal(locatorRepairsDb.getById(ID), null);
    db.exec('ROLLBACK');
  });
});
