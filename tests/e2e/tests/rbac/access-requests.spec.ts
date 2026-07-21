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

  // Create a dedicated user so we don't pollute noPermsUser shared state
  const uniqueId = Date.now().toString().slice(-6);
  requesterEmail = `e2e-ar-${uniqueId}@test.com`;
  const password = 'ARTest123!';

  await request(app).post('/api/auth/signup').send({
    username: `e2ear${uniqueId}`,
    email: requesterEmail,
    password,
  });

  requesterToken = await loginAs(requesterEmail, password);

  return () => stopMockServer();
});

describe('Access Request Workflow', () => {
  let requestId: number;

  it('user can submit an access request', async () => {
    const res = await request(app)
      .post('/api/access-requests')
      .set('Authorization', `Bearer ${requesterToken}`)
      .send({
        permission: 'dashboard:atr',
        reason: 'e2e-test: Need ATR dashboard access for Q2 analysis',
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.request).toBeDefined();
    requestId = res.body.data.request.id;
  });

  it('user can see their own pending requests', async () => {
    const res = await request(app)
      .get('/api/access-requests/mine')
      .set('Authorization', `Bearer ${requesterToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.requests).toBeInstanceOf(Array);
    expect(res.body.data.requests.length).toBeGreaterThan(0);

    const myRequest = res.body.data.requests.find((r: any) => r.id === requestId);
    expect(myRequest).toBeDefined();
    expect(myRequest.status).toBe('pending');
  });

  it('admin can see pending requests', async () => {
    const res = await request(app)
      .get('/api/access-requests/pending')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.requests).toBeInstanceOf(Array);
  });

  it('admin can get pending request count', async () => {
    const res = await request(app)
      .get('/api/access-requests/pending/count')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.count).toBeGreaterThanOrEqual(1);
  });

  it('non-admin cannot see pending requests', async () => {
    const res = await request(app)
      .get('/api/access-requests/pending')
      .set('Authorization', `Bearer ${requesterToken}`);

    expect(res.status).toBe(403);
  });

  it('admin can approve an access request', async () => {
    if (!requestId) return;

    const res = await request(app)
      .post(`/api/access-requests/${requestId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.request.status).toBe('approved');
  });

  it('after approval, user gains the permission', async () => {
    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${requesterToken}`);

    expect(meRes.body.data.permissions).toContain('dashboard:atr');
  });

  it('admin can reject an access request', async () => {
    const createRes = await request(app)
      .post('/api/access-requests')
      .set('Authorization', `Bearer ${requesterToken}`)
      .send({
        permission: 'mcp:tools',
        reason: 'e2e-test: Want MCP tools access',
      });

    const newRequestId = createRes.body.data.request.id;

    const rejectRes = await request(app)
      .post(`/api/access-requests/${newRequestId}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.success).toBe(true);
    expect(rejectRes.body.data.request.status).toBe('rejected');

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${requesterToken}`);

    expect(meRes.body.data.permissions).not.toContain('mcp:tools');
  });
});
