import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import { startTestServer, addUser } from './helpers.js';
import { createApp } from '../server/app.js';
import { createMailer } from '../server/lib/mailer.js';
import { openDb, migrate } from '../server/db.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = join(root, 'server/migrations');

async function startSecondInstance(db) {
  const app = createApp({ db, mailer: createMailer(db, { delayMs: 1 }) });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, { method = 'GET', body, userId } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(userId ? { 'x-user-id': String(userId) } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }
  return { request, close: () => new Promise((r) => server.close(r)) };
}

test('digest includes leads that arrived late at night IST even if the server TZ is UTC', async () => {
  const result = spawnSync(process.execPath, [join(root, 'test/digest-utc-runner.js')], {
    cwd: root,
    env: { ...process.env, TZ: 'UTC' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);

  const t = await startTestServer({ clock: () => new Date('2026-12-25T09:00:00+05:30') });
  try {
    t.db
      .prepare('INSERT INTO leads (name, email, message, team, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('Night Owl', 'night@mail.example', 'Late enquiry', 'sales', '2026-12-23T19:45:00.000Z');
    const res = await t.request('/api/internal/digest', { method: 'POST' });
    assert.equal(res.status, 200);
    assert.equal(res.body.date, '2026-12-24');
    assert.equal(res.body.count, 1);
    assert.equal(res.body.leads[0].name, 'Night Owl');
  } finally {
    await t.close();
  }
});

test('leads today count is shared across API instances and does not reset to zero', async () => {
  const t = await startTestServer({ clock: () => new Date('2026-12-25T11:00:00+05:30') });
  let other;
  try {
    await t.request('/api/leads', {
      method: 'POST',
      body: { name: 'A', email: 'a@mail.example', message: 'Hi' },
    });
    await t.request('/api/leads', {
      method: 'POST',
      body: { name: 'B', email: 'b@mail.example', message: 'Hi' },
    });

    addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
    const first = await t.request('/api/stats', { userId: 1 });
    assert.equal(first.body.leadsToday, 2);

    other = await startSecondInstance(t.db);
    const second = await other.request('/api/stats', { userId: 1 });
    assert.equal(second.body.leadsToday, 2);
  } finally {
    if (other) await other.close();
    await t.close();
  }
});

test('leads list uses a constant number of queries as the table grows', async () => {
  const t = await startTestServer();
  try {
    addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
    const insert = t.db.prepare(
      'INSERT INTO leads (name, email, message, team, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    for (let i = 0; i < 40; i++) {
      insert.run(`Lead ${i}`, `lead${i}@mail.example`, 'Hello', 'sales', new Date().toISOString());
    }

    let prepares = 0;
    const original = t.db.prepare.bind(t.db);
    t.db.prepare = (sql) => {
      prepares += 1;
      return original(sql);
    };

    const res = await t.request('/api/leads', { userId: 1 });
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 40);
    assert.ok(res.body.every((row) => 'notes_count' in row && 'owner_name' in row));
    // Auth lookup + one list query. N+1 would be dozens of prepares.
    assert.ok(prepares <= 4, `expected a handful of queries, got ${prepares}`);
  } finally {
    await t.close();
  }
});

test('dashboard leads-today count follows the signed-in user team scope', async () => {
  const t = await startTestServer({ clock: () => new Date('2026-12-25T11:00:00+05:30') });
  try {
    addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
    addUser(t.db, { id: 2, role: 'manager', team: 'sales' });
    addUser(t.db, { id: 3, role: 'manager', team: 'accounts' });
    addUser(t.db, { id: 4, role: 'member', team: 'sales' });

    const insert = t.db.prepare(
      'INSERT INTO leads (name, email, message, team, owner_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    insert.run('Sales A', 'sa@mail.example', 'Hi', 'sales', 2, '2026-12-25T04:00:00.000Z');
    insert.run('Sales B', 'sb@mail.example', 'Hi', 'sales', 4, '2026-12-25T05:00:00.000Z');
    insert.run('Sales open', 'so@mail.example', 'Hi', 'sales', null, '2026-12-25T05:30:00.000Z');
    insert.run('Accounts A', 'aa@mail.example', 'Hi', 'accounts', 3, '2026-12-25T06:00:00.000Z');
    insert.run('Yesterday', 'old@mail.example', 'Hi', 'sales', 2, '2026-12-24T10:00:00.000Z');

    const anonymous = await t.request('/api/stats');
    assert.equal(anonymous.status, 401);

    const admin = await t.request('/api/stats', { userId: 1 });
    assert.equal(admin.status, 200);
    assert.equal(admin.body.leadsToday, 4);
    assert.equal(admin.body.unassigned, 1);
    assert.equal(admin.body.assignedToday, 3);
    assert.equal(admin.body.total, 5);
    assert.equal(admin.body.byTeam.sales, 4);
    assert.equal(admin.body.byTeam.accounts, 1);
    assert.equal(admin.body.week.length, 7);
    assert.equal(admin.body.week.at(-1).count, 4);

    const salesManager = await t.request('/api/stats', { userId: 2 });
    assert.equal(salesManager.body.leadsToday, 3);
    assert.equal(salesManager.body.unassigned, 1);

    const accountsManager = await t.request('/api/stats', { userId: 3 });
    assert.equal(accountsManager.body.leadsToday, 1);
    assert.equal(accountsManager.body.unassigned, 0);

    const salesMember = await t.request('/api/stats', { userId: 4 });
    assert.equal(salesMember.body.leadsToday, 2);
    assert.equal(salesMember.body.unassigned, 1);
  } finally {
    await t.close();
  }
});

test('sales manager cannot see accounts-team leads', async () => {
  const t = await startTestServer();
  try {
    addUser(t.db, { id: 2, role: 'manager', team: 'sales' });
    addUser(t.db, { id: 3, role: 'manager', team: 'accounts' });
    t.db
      .prepare('INSERT INTO leads (name, email, message, team) VALUES (?, ?, ?, ?)')
      .run('Sales Lead', 'sales@mail.example', 'Project', 'sales');
    t.db
      .prepare('INSERT INTO leads (name, email, message, team) VALUES (?, ?, ?, ?)')
      .run('Accounts Lead', 'accounts@mail.example', 'Invoice', 'accounts');

    const salesList = await t.request('/api/leads', { userId: 2 });
    assert.equal(salesList.status, 200);
    assert.deepEqual(
      salesList.body.map((l) => l.team),
      ['sales'],
    );

    const accountsLead = t.db.prepare("SELECT id FROM leads WHERE team = 'accounts'").get();
    const detail = await t.request(`/api/leads/${accountsLead.id}`, { userId: 2 });
    assert.equal(detail.status, 404);

    const accountsList = await t.request('/api/leads', { userId: 3 });
    assert.deepEqual(
      accountsList.body.map((l) => l.team),
      ['accounts'],
    );
  } finally {
    await t.close();
  }
});

test('notes keep their text after the content-column migration', async () => {
  const db = openDb(':memory:');
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  for (const file of files.filter((f) => f <= '003_notes_content.sql')) {
    db.exec(readFileSync(join(migrationsDir, file), 'utf8'));
    db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(file, new Date().toISOString());
  }
  db.prepare('INSERT INTO users (id, name, email, role, team) VALUES (?, ?, ?, ?, ?)').run(
    1,
    'Asha',
    'asha@test.example',
    'admin',
    'sales',
  );
  db.prepare('INSERT INTO leads (name, email, message, team) VALUES (?, ?, ?, ?)').run(
    'A',
    'a@mail.example',
    'Hi',
    'sales',
  );
  db.prepare('INSERT INTO notes (lead_id, author_id, body) VALUES (?, ?, ?)').run(1, 1, 'Called the client');
  assert.equal(db.prepare('SELECT content FROM notes WHERE id = 1').get().content, null);

  migrate(db);

  const t = await startTestServer();
  try {
    addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
    const lead = await t.request('/api/leads', {
      method: 'POST',
      body: { name: 'A', email: 'a@mail.example', message: 'Hi' },
    });
    t.db.prepare('INSERT INTO notes (lead_id, author_id, body, content) VALUES (?, ?, ?, ?)').run(
      lead.body.id,
      1,
      'Called the client',
      db.prepare('SELECT content FROM notes WHERE id = 1').get().content,
    );

    const detail = await t.request(`/api/leads/${lead.body.id}`, { userId: 1 });
    assert.equal(detail.status, 200);
    assert.equal(detail.body.notes.length, 1);
    assert.equal(detail.body.notes[0].text, 'Called the client');
    assert.equal(db.prepare('SELECT content FROM notes WHERE id = 1').get().content, 'Called the client');
  } finally {
    await t.close();
  }
});

test('repeat enquiry submissions create one lead and one thank-you email', async () => {
  const t = await startTestServer();
  try {
    const payload = {
      name: 'Dup User',
      email: 'dup@mail.example',
      message: 'Please call me',
      submission_id: 'submit-once-1',
    };

    const [first, second] = await Promise.all([
      t.request('/api/leads', { method: 'POST', body: payload }),
      t.request('/api/leads', { method: 'POST', body: payload }),
    ]);

    assert.ok([200, 201].includes(first.status));
    assert.ok([200, 201].includes(second.status));
    assert.equal(first.body.id, second.body.id);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 1);
    assert.equal(t.db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE to_addr = 'dup@mail.example'").get().n, 1);
  } finally {
    await t.close();
  }
});
