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

describe('Integration: Auth → RBAC → Dashboard Access', () => {
  const uniqueId = Date.now().toString().slice(-6);
  const newUserEmail = `e2e-ig-${uniqueId}@test.com`;
  const newUserPassword = 'IntegTest123!';
  let newUserId: string;

  it('Step 1: Create a new user via signup', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({
        username: `e2e-ig-${uniqueId}`,
        email: newUserEmail,
        password: newUserPassword,
      });

    expect(res.status).toBe(201);
    newUserId = res.body.data.user.id;
    expect(res.body.data.user.permissions).toContain('rag:confluence');
    expect(res.body.data.user.permissions).not.toContain('dashboard:mje');
  });

  it('Step 2: New user CANNOT access MJE dashboard', async () => {
    const token = await loginAs(newUserEmail, newUserPassword);

    const res = await request(app)
      .get('/api/mje/filters')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });

  it('Step 3: Admin grants dashboard:mje permission', async () => {
    const res = await request(app)
      .post(`/api/rbac/users/${newUserId}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permission: 'dashboard:mje' });

    expect(res.status).toBe(200);
    expect(res.body.data.permissions).toContain('dashboard:mje');
  });

  it('Step 4: User CAN now access MJE dashboard', async () => {
    const token = await loginAs(newUserEmail, newUserPassword);

    const res = await request(app)
      .get('/api/mje/filters')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).not.toBe(403);
  });

  it('Step 5: User still CANNOT access ATR dashboard', async () => {
    const token = await loginAs(newUserEmail, newUserPassword);

    const res = await request(app)
      .get('/api/atr/filters')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });

  it('Step 6: Audit trail shows the permission grant', async () => {
    const res = await request(app)
      .get(`/api/rbac/users/${newUserId}/audit`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.audit).toBeInstanceOf(Array);

    const grantEntry = res.body.data.audit.find(
      (entry: any) => entry.action === 'granted' && entry.permission_string === 'dashboard:mje'
    );
    expect(grantEntry).toBeDefined();
  });
});
