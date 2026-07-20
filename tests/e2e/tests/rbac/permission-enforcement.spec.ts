import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app, initializeApp } from '../../helpers/app.js';
import { startMockServer, stopMockServer } from '../../mocks/server.js';
import { loginAs } from '../../setup/auth-helpers.js';
import { TEST_USERS } from '../../fixtures/users.js';

let adminToken: string;
let mjeToken: string;
let noPermsToken: string;

beforeAll(async () => {
  startMockServer();
  await initializeApp();

  adminToken = await loginAs(TEST_USERS.admin.email, TEST_USERS.admin.password);
  mjeToken = await loginAs(TEST_USERS.mjeUser.email, TEST_USERS.mjeUser.password);
  noPermsToken = await loginAs(TEST_USERS.noPermsUser.email, TEST_USERS.noPermsUser.password);

  return () => {
    stopMockServer();
  };
});

describe('Permission Enforcement — MJE Dashboard', () => {
  it('user with dashboard:mje can access MJE endpoints', async () => {
    const res = await request(app)
      .get('/api/mje/filters')
      .set('Authorization', `Bearer ${mjeToken}`);

    expect(res.status).not.toBe(403);
  });

  it('user without dashboard:mje gets 403 on MJE endpoints', async () => {
    const res = await request(app)
      .get('/api/mje/filters')
      .set('Authorization', `Bearer ${noPermsToken}`);

    expect(res.status).toBe(403);
  });

  it('user without dashboard:mje gets 403 on MJE KPIs', async () => {
    const res = await request(app)
      .get('/api/mje/kpis')
      .set('Authorization', `Bearer ${noPermsToken}`);

    expect(res.status).toBe(403);
  });
});

describe('Permission Enforcement — ATR Dashboard', () => {
  let atrToken: string;

  beforeAll(async () => {
    atrToken = await loginAs(TEST_USERS.atrUser.email, TEST_USERS.atrUser.password);
  });

  it('user with dashboard:atr can access ATR endpoints', async () => {
    const res = await request(app)
      .get('/api/atr/filters')
      .set('Authorization', `Bearer ${atrToken}`);

    expect(res.status).not.toBe(403);
  });

  it('MJE user cannot access ATR endpoints', async () => {
    const res = await request(app)
      .get('/api/atr/filters')
      .set('Authorization', `Bearer ${mjeToken}`);

    expect(res.status).toBe(403);
  });
});

describe('Permission Enforcement — RBAC Admin', () => {
  it('admin can access RBAC endpoints', async () => {
    const res = await request(app)
      .get('/api/rbac/permissions')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
  });

  it('non-admin gets 403 on RBAC endpoints', async () => {
    const res = await request(app)
      .get('/api/rbac/permissions')
      .set('Authorization', `Bearer ${mjeToken}`);

    expect(res.status).toBe(403);
  });

  it('non-admin cannot grant permissions', async () => {
    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${noPermsToken}`);

    const userId = meRes.body.data.id || meRes.body.data._id;

    const res = await request(app)
      .post(`/api/rbac/users/${userId}/permissions`)
      .set('Authorization', `Bearer ${noPermsToken}`)
      .send({ permission: 'dashboard:mje' });

    expect(res.status).toBe(403);
  });
});

describe('Permission Enforcement — Jira Intake', () => {
  let jiraToken: string;

  beforeAll(async () => {
    jiraToken = await loginAs(TEST_USERS.jiraUser.email, TEST_USERS.jiraUser.password);
  });

  it('user with jira_intake:submit can access jira metadata', async () => {
    const res = await request(app)
      .get('/api/jira-intake/metadata')
      .set('Authorization', `Bearer ${jiraToken}`);

    expect(res.status).not.toBe(403);
  });

  it('user without jira_intake:submit gets 403', async () => {
    const res = await request(app)
      .get('/api/jira-intake/metadata')
      .set('Authorization', `Bearer ${noPermsToken}`);

    expect(res.status).toBe(403);
  });
});

describe('Permission Enforcement — Unauthenticated', () => {
  it('no token returns 401 on protected routes', async () => {
    const endpoints = [
      '/api/mje/filters',
      '/api/atr/filters',
      '/api/rbac/permissions',
      '/api/chat',
      '/api/conversations',
    ];

    for (const endpoint of endpoints) {
      const res = await request(app).get(endpoint);
      expect(res.status).toBe(401);
    }
  });

  it('health endpoint is public', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
  });
});
