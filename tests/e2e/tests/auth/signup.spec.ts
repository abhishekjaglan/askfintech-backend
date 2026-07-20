import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app, initializeApp } from '../../helpers/app.js';
import { startMockServer, stopMockServer } from '../../mocks/server.js';

beforeAll(async () => {
  startMockServer();
  await initializeApp();
});

afterAll(() => {
  stopMockServer();
});

describe('POST /api/auth/signup', () => {
  const uniqueId = Date.now().toString().slice(-6);

  it('creates a new user and returns token', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({
        username: `e2e-su-${uniqueId}`,
        email: `e2e-su-${uniqueId}@test.com`,
        password: 'NewUser123!',
        firstName: 'New',
        lastName: 'User',
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.token).toBeDefined();
    expect(res.body.data.user.email).toBe(`e2e-su-${uniqueId}@test.com`);
    expect(res.body.data.user.username).toBe(`e2e-su-${uniqueId}`);
    expect(res.body.data.user.permissions).toContain('rag:confluence');
    expect(res.body.data.user.role).toBe('user');
  });

  it('newly signed up user can login immediately', async () => {
    const email = `e2e-sl-${uniqueId}@test.com`;
    const password = 'LoginTest123!';

    // Signup
    const signupRes = await request(app)
      .post('/api/auth/signup')
      .send({
        username: `e2e-sl-${uniqueId}`,
        email,
        password,
      });
    expect(signupRes.status).toBe(201);

    // Login with the same credentials
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email, password });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.token).toBeDefined();
    expect(loginRes.body.data.user.email).toBe(email);
  });

  it('returns 400 when required fields are missing', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email: 'incomplete@test.com' });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('returns 400 for duplicate email', async () => {
    const email = `e2e-dp-${uniqueId}@test.com`;

    // First signup
    await request(app)
      .post('/api/auth/signup')
      .send({
        username: `e2e-dp1-${uniqueId}`,
        email,
        password: 'DupTest123!',
      });

    // Second signup with same email
    const res = await request(app)
      .post('/api/auth/signup')
      .send({
        username: `e2e-dp2-${uniqueId}`,
        email,
        password: 'DupTest123!',
      });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('returns 400 for duplicate username', async () => {
    const username = `e2e-du-${uniqueId}`;

    // First signup
    await request(app)
      .post('/api/auth/signup')
      .send({
        username,
        email: `e2e-du1-${uniqueId}@test.com`,
        password: 'DupTest123!',
      });

    // Second signup with same username
    const res = await request(app)
      .post('/api/auth/signup')
      .send({
        username,
        email: `e2e-du2-${uniqueId}@test.com`,
        password: 'DupTest123!',
      });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });
});

describe('GET /api/auth/me', () => {
  it('returns current user data with valid token', async () => {
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'e2e-admin@test.com',
        password: 'TestPass123!',
      });

    const token = loginRes.body.data.token;

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(meRes.status).toBe(200);
    expect(meRes.body.success).toBe(true);
    expect(meRes.body.data.email).toBe('e2e-admin@test.com');
    expect(meRes.body.data.permissions).toBeInstanceOf(Array);
  });

  it('returns 401 with invalid token', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer invalid-token-here');

    expect(res.status).toBe(401);
  });

  it('returns 401 with no Authorization header', async () => {
    const res = await request(app).get('/api/auth/me');

    expect(res.status).toBe(401);
  });
});
