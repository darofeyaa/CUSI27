'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const PORT = 3099;
const BASE = `http://127.0.0.1:${PORT}`;
let serverProc;

before(async () => {
  serverProc = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'test',
      JWT_SECRET: 'test-secret-key-at-least-32-characters-long-12345',
      DB_PATH: ':memory:'
    },
    stdio: 'ignore'
  });

  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(`${BASE}/api/cities`);
      if (r.ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
});

after(() => {
  if (serverProc) serverProc.kill();
});

describe('SmartSchool API & Security Verification', () => {
  it('REQ-F-03: Veřejný katalog a města jsou dostupná bez přihlášení', async () => {
    const citiesRes = await fetch(`${BASE}/api/cities`);
    assert.equal(citiesRes.status, 200);
    const cities = await citiesRes.json();
    assert.ok(Array.isArray(cities) && cities.length > 0);

    const catRes = await fetch(`${BASE}/api/catalog`);
    assert.equal(catRes.status, 200);
  });

  it('REQ-N-02: Chráněné endpointy vrací 401 bez přihlášení', async () => {
    const res = await fetch(`${BASE}/api/student/my-courses`);
    assert.equal(res.status, 401);
  });

  it('REQ-F-01 & REQ-F-02: Registrace vrací stav ověření a blokuje nevalidní heslo', async () => {
    const badRes = await fetch(`${BASE}/api/auth/register/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'test@example.cz', password: '123' })
    });
    assert.equal(badRes.status, 400);

    const okRes = await fetch(`${BASE}/api/auth/register/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'student.test@example.cz', password: 'StrongPassword123' })
    });
    assert.ok([200, 201].includes(okRes.status));
  });

  it('REQ-S-03: Chyby API mají jednotný JSON formát { error }', async () => {
    const res = await fetch(`${BASE}/api/admin/users`);
    assert.equal(res.status, 401);
    const data = await res.json();
    assert.ok(typeof data.error === 'string');
  });
});
