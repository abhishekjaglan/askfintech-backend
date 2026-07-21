import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app, initializeApp } from '../../helpers/app.js';
import { startMockServer, stopMockServer } from '../../mocks/server.js';
import { loginAs } from '../../setup/auth-helpers.js';
import { TEST_USERS } from '../../fixtures/users.js';

let adminToken: string;

beforeAll(async () => {
  startMockServer();
  await initializeApp();
  adminToken = await loginAs(TEST_USERS.admin.email, TEST_USERS.admin.password);

  return () => stopMockServer();
});

describe('Integration: User Permission Flow', () => {
  const uniqueId = Date.now().toString().slice(-6);
  const testEmail = `e2e-pf-${uniqueId}@test.com`;
  const testPassword = 'PermFlow123!';
  let userId: string;

  it('Step 1: Create user with only default permissions', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({
        username: `e2e-pf-${uniqueId}`,
        email: testEmail,
        password: testPassword,
      });

    expect(res.status).toBe(201);
    userId = res.body.data.user.id;
    expect(res.body.data.user.permissions).toEqual(['rag:confluence']);
  });

  it('Step 2: Admin grants 3 permissions at once', async () => {
    const permissions = ['rag:confluence', 'dashboard:mje', 'dashboard:atr', 'jira_intake:submit'];

    const res = await request(app)
      .put(`/api/rbac/users/${userId}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permissions });

    expect(res.status).toBe(200);
    expect(res.body.data.permissions).toEqual(expect.arrayContaining(permissions));
  });

  it('Step 3: User can access all 3 features', async () => {
    const token = await loginAs(testEmail, testPassword);

    // MJE dashboard
    const mjeRes = await request(app)
      .get('/api/mje/filters')
      .set('Authorization', `Bearer ${token}`);
    expect(mjeRes.status).not.toBe(403);

    // ATR dashboard
    const atrRes = await request(app)
      .get('/api/atr/filters')
      .set('Authorization', `Bearer ${token}`);
    expect(atrRes.status).not.toBe(403);

    // Jira intake
    const jiraRes = await request(app)
      .get('/api/jira-intake/metadata')
      .set('Authorization', `Bearer ${token}`);
    expect(jiraRes.status).not.toBe(403);
  });

  it('Step 4: Admin revokes dashboard:atr', async () => {
    const res = await request(app)
      .delete(`/api/rbac/users/${userId}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permission: 'dashboard:atr' });

    expect(res.status).toBe(200);
    expect(res.body.data.permissions).not.toContain('dashboard:atr');
  });

  it('Step 5: User still has MJE and Jira, but NOT ATR', async () => {
    const token = await loginAs(testEmail, testPassword);

    // MJE still works
    const mjeRes = await request(app)
      .get('/api/mje/filters')
      .set('Authorization', `Bearer ${token}`);
    expect(mjeRes.status).not.toBe(403);

    // ATR is now blocked
    const atrRes = await request(app)
      .get('/api/atr/filters')
      .set('Authorization', `Bearer ${token}`);
    expect(atrRes.status).toBe(403);

    // Jira still works
    const jiraRes = await request(app)
      .get('/api/jira-intake/metadata')
      .set('Authorization', `Bearer ${token}`);
    expect(jiraRes.status).not.toBe(403);
  });

  it('Step 6: Verify /me reflects correct permissions', async () => {
    const token = await loginAs(testEmail, testPassword);

    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.permissions).toContain('dashboard:mje');
    expect(res.body.data.permissions).toContain('jira_intake:submit');
    expect(res.body.data.permissions).not.toContain('dashboard:atr');
  });
});
