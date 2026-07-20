import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app, initializeApp } from '../../helpers/app.js';
import { startMockServer, stopMockServer } from '../../mocks/server.js';
import { loginAs } from '../../setup/auth-helpers.js';
import { TEST_USERS } from '../../fixtures/users.js';

let adminToken: string;
let requesterToken: string;
let requesterEmail: string;

beforeAll(async () => {
  startMockServer();
  await initializeApp();
  adminToken = await loginAs(TEST_USERS.admin.email, TEST_USERS.admin.password);

  // Create a dedicated user for this test to avoid shared-state conflicts
  const uniqueId = Date.now().toString().slice(-6);
  requesterEmail = `e2e-arl-${uniqueId}@test.com`;
  const password = 'ARLifecycle123!';

  await request(app).post('/api/auth/signup').send({
    username: `e2earl${uniqueId}`,
    email: requesterEmail,
    password,
  });

  requesterToken = await loginAs(requesterEmail, password);

  return () => stopMockServer();
});

describe('Integration: Access Request Lifecycle', () => {
  let requestId: number;

  it('Step 1: User cannot access ATR dashboard', async () => {
    const res = await request(app)
      .get('/api/atr/filters')
      .set('Authorization', `Bearer ${requesterToken}`);

    expect(res.status).toBe(403);
  });

  it('Step 2: User submits access request for dashboard:atr', async () => {
    const res = await request(app)
      .post('/api/access-requests')
      .set('Authorization', `Bearer ${requesterToken}`)
      .send({
        permission: 'dashboard:atr',
        reason: 'e2e-test: Integration test - need ATR access',
      });

    expect(res.status).toBe(201);
    requestId = res.body.data.request.id;
    expect(requestId).toBeDefined();
  });

  it('Step 3: Request appears in user\'s pending list', async () => {
    const res = await request(app)
      .get('/api/access-requests/mine')
      .set('Authorization', `Bearer ${requesterToken}`);

    expect(res.status).toBe(200);
    const pending = res.body.data.requests.find(
      (r: any) => r.id === requestId
    );
    expect(pending).toBeDefined();
    expect(pending.status).toBe('pending');
  });

  it('Step 4: Admin sees the pending request', async () => {
    const res = await request(app)
      .get('/api/access-requests/pending')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    const found = res.body.data.requests.find(
      (r: any) => r.id === requestId
    );
    expect(found).toBeDefined();
  });

  it('Step 5: Admin approves the request', async () => {
    const res = await request(app)
      .post(`/api/access-requests/${requestId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('Step 6: User now has dashboard:atr permission', async () => {
    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${requesterToken}`);

    expect(meRes.body.data.permissions).toContain('dashboard:atr');
  });

  it('Step 7: User can now access ATR dashboard', async () => {
    const res = await request(app)
      .get('/api/atr/filters')
      .set('Authorization', `Bearer ${requesterToken}`);

    expect(res.status).not.toBe(403);
  });
});
