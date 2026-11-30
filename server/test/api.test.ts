/**
 * API tests: the main flows end to end, through real HTTP requests.
 *
 * They use a SEPARATE database, "drrc_test" (created automatically and reset
 * on every run), so your demo data in "drrc" is never touched. The AI and the
 * internet services are switched off for the test, so results do not depend
 * on Gemini, OSRM or Nominatim:
 *   - triage runs in keyword mode,
 *   - routing falls back to the labelled straight-line estimate,
 *   - places are found from the Chennai locality list only.
 * Batches are run directly (no waiting for the 60-second clock).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';
import pg from 'pg';

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEST_DB = 'drrc_test';

// Same PostgreSQL login as server/.env, but the test database.
const realUrl = process.env.DATABASE_URL ?? parse(readFileSync(path.join(serverDir, '.env'))).DATABASE_URL;
const testUrl = new URL(realUrl);
testUrl.pathname = `/${TEST_DB}`;

// These must be set BEFORE the app's modules load (env.ts reads them once).
Object.assign(process.env, {
  DATABASE_URL: testUrl.toString(),
  GEMINI_API_KEY: '',
  OSRM_URL: 'http://127.0.0.1:9', // nothing listens there: the estimate fallback is used
  NOMINATIM_URL: 'http://127.0.0.1:9',
  OPEN_METEO_URL: 'http://127.0.0.1:9',
});

let baseUrl = '';
let server: http.Server;
let db: pg.Pool;
let processBatch: () => Promise<unknown>;
let runSupervisor: (trigger: 'batch' | 'recheck') => Promise<unknown>;
let closePool: () => Promise<void>;

async function call(method: string, url: string, token?: string, body?: unknown) {
  const response = await fetch(baseUrl + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: (await response.json().catch(() => ({}))) as any };
}

async function login(email: string, password: string): Promise<string> {
  const { status, data } = await call('POST', '/api/auth/login', undefined, { email, password });
  assert.equal(status, 200, `login ${email}`);
  return data.token;
}

/** Puts a social media post in the queue the way a crawler does. */
async function queuePost(text: string, platform: string, point?: { lat: number; lng: number }) {
  const { rows } = await db.query(
    `INSERT INTO reports (source, platform, external_id, text, location, reporter)
     VALUES ('social_media', $1, $2, $3, CASE WHEN $4::boolean THEN ST_MakePoint($5, $6)::geography END, '@test')
     RETURNING id`,
    [platform, `t-${Math.random()}`, text, Boolean(point), point?.lng ?? 0, point?.lat ?? 0],
  );
  return rows[0].id as number;
}

const reportStatus = async (id: number) =>
  (await db.query('SELECT processing_status AS status, incident_id AS "incidentId", skip_reason AS "skipReason" FROM reports WHERE id = $1', [id])).rows[0];

before(async () => {
  // Create the test database once, then reset it with the real migrations and seed data.
  const admin = new pg.Client({ connectionString: realUrl });
  await admin.connect();
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [TEST_DB]);
  if (exists.rowCount === 0) await admin.query(`CREATE DATABASE ${TEST_DB}`);
  await admin.end();

  const run = (script: string, ...args: string[]) => {
    try {
      execFileSync(process.execPath, ['--import', 'tsx', script, ...args], { cwd: serverDir, env: process.env, stdio: 'pipe' });
    } catch (error) {
      const output = error as { stdout?: Buffer; stderr?: Buffer };
      throw new Error(`${script} failed:\n${output.stdout?.toString() ?? ''}${output.stderr?.toString() ?? ''}`);
    }
  };
  run('src/db/migrate.ts', '--reset');
  run('src/db/seed.ts');

  const { createApp } = await import('../src/app');
  ({ processBatch } = await import('../src/modules/batches/batch.service'));
  ({ runSupervisor } = await import('../src/agents/supervisor/supervisorGraph'));
  const poolModule = await import('../src/db/pool');
  closePool = () => poolModule.pool.end();

  db = new pg.Pool({ connectionString: testUrl.toString() });
  server = http.createServer(createApp());
  await new Promise<void>((resolve) => server.listen(0, resolve));
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await db.end();
  await closePool();
});

describe('login and permissions', () => {
  test('health check is public', async () => {
    assert.deepEqual((await call('GET', '/api/health')).data, { ok: true });
  });

  test('wrong password gives the same message as an unknown email', async () => {
    const wrong = await call('POST', '/api/auth/login', undefined, { email: 'commander@drrc.local', password: 'nope' });
    const unknown = await call('POST', '/api/auth/login', undefined, { email: 'nobody@drrc.local', password: 'nope' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.data.error, 'Incorrect email or password.');
    assert.equal(unknown.data.error, wrong.data.error);
  });

  test('roles are checked on the server', async () => {
    const responder = await login('responder1@drrc.local', 'Responder@123');
    const admin = await login('admin@drrc.local', 'Admin@123');
    assert.equal((await call('GET', '/api/incidents')).status, 401);
    assert.equal((await call('GET', '/api/incidents', responder)).status, 403);
    assert.equal((await call('POST', '/api/dispatch/incidents/1/recommend', admin)).status, 403);
    assert.equal((await call('GET', '/api/users', await login('commander@drrc.local', 'Commander@123'))).status, 403);
  });
});

describe('report queue and batch processing', () => {
  let commander: string;
  let floodIncidentId: number;

  before(async () => {
    commander = await login('commander@drrc.local', 'Commander@123');
  });

  test('a form report is queued, not processed straight away', async () => {
    const { status, data } = await call('POST', '/api/reports', commander, {
      text: 'Caller reports water entered houses in Velachery, waist deep, elderly couple trapped.',
      lat: 12.98017,
      lng: 80.22285,
      address: 'Velachery, Chennai',
    });
    assert.equal(status, 201);
    assert.equal(data.status, 'queued');
    assert.equal((await reportStatus(data.reportId)).status, 'queued');
    assert.equal((await call('GET', '/api/incidents', commander)).data.incidents.length, 0);
  });

  test('the batch turns it into an incident (keyword mode, marked for checking)', async () => {
    await processBatch();
    const { incidents } = (await call('GET', '/api/incidents', commander)).data;
    assert.equal(incidents.length, 1);
    assert.equal(incidents[0].type, 'flood');
    assert.equal(incidents[0].classifiedBy, 'rules');
    assert.equal(incidents[0].needsReview, true);
    floodIncidentId = incidents[0].id;
  });

  test('one batch: merge, skip chatter and reposts, find places from text, ask for a location', async () => {
    const nearby = await queuePost('Velachery main road flooded, water knee deep inside houses', 'mock', { lat: 12.9806, lng: 80.2232 });
    const chatter = await queuePost('Chennai rains are something else today! Stay safe everyone', 'mock', { lat: 13.07, lng: 80.25 });
    const named = await queuePost('Water entered houses in Saidapet, families trapped on terraces', 'mastodon');
    const repost = await queuePost('Water entered houses in Saidapet, families trapped on terraces!!', 'bluesky');
    const noPlace = await queuePost('Our street is flooded and my grandmother cannot walk, please help', 'telegram');
    await processBatch();

    const merged = await reportStatus(nearby);
    assert.equal(merged.status, 'processed');
    assert.equal(merged.incidentId, floodIncidentId, 'merged into the existing incident (within 500 m)');
    assert.equal((await reportStatus(chatter)).status, 'skipped');
    assert.match((await reportStatus(repost)).skipReason, /repost/);
    const saidapet = await reportStatus(named);
    assert.equal(saidapet.status, 'processed');
    assert.notEqual(saidapet.incidentId, floodIncidentId, 'Saidapet is another event');
    assert.equal((await reportStatus(noPlace)).status, 'needs_location');

    const incident = (await call('GET', `/api/incidents/${floodIncidentId}`, commander)).data.incident;
    assert.equal(incident.reportCount, 2);

    const batch = (await call('GET', '/api/batches', commander)).data.batches[0];
    assert.equal(batch.reportCount, 5);
    assert.equal(batch.method, 'rules');
    assert.equal(batch.skipped, 2);
    assert.equal(batch.needsLocation, 1);
  });

  test('a commander pins the report without a location; the next batch processes it', async () => {
    const [report] = (await call('GET', '/api/reports/needs-location', commander)).data.reports;
    const pinned = await call('POST', `/api/reports/${report.id}/location`, commander, { lat: 13.0408, lng: 80.20298, address: 'K.K. Nagar' });
    assert.equal(pinned.data.report.status, 'queued');
    assert.equal((await call('POST', `/api/reports/${report.id}/location`, commander, { lat: 13, lng: 80 })).status, 409);
    await processBatch();
    assert.equal((await reportStatus(report.id)).status, 'processed');
  });
});

describe('dispatch, lifecycle and the Supervisor Agent', () => {
  let commander: string;
  let incidentId: number;
  let decisionId: number;
  let unitId: number;

  before(async () => {
    commander = await login('commander@drrc.local', 'Commander@123');
    incidentId = (await call('GET', '/api/incidents', commander)).data.incidents.find((i: any) => i.type === 'flood').id;
  });

  test('the Dispatch Agent recommends a unit with a labelled estimate when routing is down', async () => {
    const { data } = await call('POST', `/api/dispatch/incidents/${incidentId}/recommend`, commander);
    const best = data.decision.recommendation.candidates[0];
    assert.equal(best.etaSource, 'estimate');
    assert.match(data.decision.rationale, /rough estimates/);
    assert.equal(data.decision.requestedBy, 'commander');
    assert.ok(data.decision.escalation.includes('low_confidence'), 'keyword results are escalated');
    decisionId = data.decision.id;
    unitId = data.decision.recommendedResourceId;
  });

  test('accepting sends the unit; answering twice is refused', async () => {
    const accepted = await call('POST', `/api/dispatch/decisions/${decisionId}/accept`, commander);
    assert.equal(accepted.status, 200);
    const unit = (await call('GET', `/api/resources/${unitId}`, commander)).data.resource;
    assert.equal(unit.status, 'en_route');
    assert.equal((await call('POST', `/api/dispatch/decisions/${decisionId}/accept`, commander)).status, 409);
  });

  test('arrived and resolved free the unit again', async () => {
    await call('POST', `/api/incidents/${incidentId}/status`, commander, { status: 'on_scene' });
    const resolved = await call('POST', `/api/incidents/${incidentId}/status`, commander, { status: 'resolved' });
    assert.equal(resolved.data.incident.status, 'resolved');
    assert.equal((await call('GET', `/api/resources/${unitId}`, commander)).data.resource.status, 'available');
  });

  test('the Supervisor prepares one recommendation per waiting incident, never the same unit twice', async () => {
    for (const [i, place] of [[13.0636, 80.2627], [13.0365, 80.25], [13.0012, 80.2565]].entries()) {
      await queuePost(`Building wall collapsed, people trapped under debris ${i}`, 'mock', { lat: place[0], lng: place[1] });
    }
    await runSupervisor('batch');
    const { rows } = await db.query(
      `SELECT d.recommended_resource_id AS unit, d.requested_by AS "requestedBy"
         FROM dispatch_decisions d JOIN incidents i ON i.id = d.incident_id
        WHERE d.human_action = 'pending' AND i.status = 'open'`,
    );
    assert.ok(rows.length >= 3);
    assert.ok(rows.every((r) => r.requestedBy === 'supervisor'));
    assert.equal(new Set(rows.map((r) => r.unit)).size, rows.length, 'no unit recommended twice');
  });
});

describe('commander tools, accounts, log and analytics', () => {
  let commander: string;
  let admin: string;

  before(async () => {
    commander = await login('commander@drrc.local', 'Commander@123');
    admin = await login('admin@drrc.local', 'Admin@123');
  });

  test('re-prioritise within limits, with the reason in the explanation', async () => {
    const [incident] = (await call('GET', '/api/incidents', commander)).data.incidents;
    const changed = await call('PUT', `/api/incidents/${incident.id}/priority`, commander, { adjustment: -10, reason: 'test' });
    assert.match(changed.data.incident.urgencyReason, /a commander removed 10 pts/);
    assert.equal((await call('PUT', `/api/incidents/${incident.id}/priority`, commander, { adjustment: 31 })).status, 400);
  });

  test('split a report off, then merge it back', async () => {
    const incidents = (await call('GET', '/api/incidents', commander)).data.incidents;
    const withTwo = incidents.find((i: any) => i.reportCount >= 2 && i.assignedUnits.length === 0);
    if (!withTwo) return; // nothing to split in this data set
    const { reports } = (await call('GET', `/api/incidents/${withTwo.id}`, commander)).data;
    const split = await call('POST', `/api/incidents/${withTwo.id}/split`, commander, { reportIds: [reports[1].id] });
    assert.equal(split.data.incident.reportCount, 1);
    const merged = await call('POST', `/api/incidents/${split.data.incident.id}/merge`, commander, { intoId: withTwo.id });
    assert.equal(merged.data.incident.reportCount, withTwo.reportCount);
  });

  test('admin manages accounts; a switched-off account cannot log in', async () => {
    const created = await call('POST', '/api/users', admin, {
      name: 'Test Person', email: 'test.person@drrc.local', role: 'commander', password: 'Testing@123',
    });
    assert.equal(created.status, 201);
    assert.equal((await call('POST', '/api/users', admin, { name: 'Again', email: 'test.person@drrc.local', role: 'commander', password: 'Testing@123' })).status, 409);
    // A token issued before the account is switched off must stop working at once.
    const earlierToken = await login('test.person@drrc.local', 'Testing@123');
    assert.equal((await call('GET', '/api/incidents', earlierToken)).status, 200);
    await call('POST', `/api/users/${created.data.user.id}/deactivate`, admin);
    assert.equal((await call('POST', '/api/auth/login', undefined, { email: 'test.person@drrc.local', password: 'Testing@123' })).status, 403);
    assert.equal((await call('GET', '/api/incidents', earlierToken)).status, 401);
  });

  test('a role change applies to an existing token', async () => {
    const created = await call('POST', '/api/users', admin, {
      name: 'Role Change', email: 'role.change@drrc.local', role: 'commander', password: 'Testing@123',
    });
    const token = await login('role.change@drrc.local', 'Testing@123');
    assert.equal((await call('GET', '/api/incidents', token)).status, 200);
    await call('PUT', `/api/users/${created.data.user.id}`, admin, { name: 'Role Change', role: 'responder' });
    assert.equal((await call('GET', '/api/incidents', token)).status, 403);
  });

  test('photo upload accepts real images only', async () => {
    const send = async (bytes: Buffer, type: string) => {
      const form = new FormData();
      form.append('image', new Blob([new Uint8Array(bytes)], { type }), 'photo');
      const response = await fetch(`${baseUrl}/api/uploads`, { method: 'POST', headers: { Authorization: `Bearer ${commander}` }, body: form });
      return { status: response.status, data: (await response.json()) as any };
    };
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const ok = await send(png, 'image/png');
    assert.equal(ok.status, 201);
    assert.match(ok.data.url, /^\/uploads\/[a-f0-9]{32}\.png$/);
    assert.equal((await fetch(baseUrl + ok.data.url)).status, 200);
    // A text file that claims to be a JPG is refused.
    const fake = await send(Buffer.from('not really a photo'), 'image/jpeg');
    assert.equal(fake.status, 400);
    assert.equal(fake.data.error, 'Please choose a photo (JPG, PNG or WebP).');
  });

  test('decision log and analytics answer', async () => {
    const log = await call('GET', '/api/audit?area=dispatch', commander);
    assert.ok(log.data.entries.length > 0);
    assert.ok(log.data.entries.every((e: any) => e.action.startsWith('dispatch.')));
    const analytics = await call('GET', '/api/analytics', commander);
    assert.equal(analytics.status, 200);
    assert.ok(analytics.data.summary.incidents > 0);
    assert.ok(analytics.data.decisions.length > 0);
  });
});
