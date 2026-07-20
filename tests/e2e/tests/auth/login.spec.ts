import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app, initializeApp } from '../../helpers/app.js';
import { TEST_USERS } from '../../fixtures/users.js';
import { startMockServer, stopMockServer } from '../../mocks/server.js';

beforeAll(async () => {
  startMockServer();
  await initializeApp();

  return () => {
    stopMockServer();
  };
});

describe('POST /api/auth/login', () => {
  it('returns JWT token and user data for valid credentials', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: TEST_USERS.admin.email,
        password: TEST_USERS.admin.password,
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.token).toBeDefined();
    expect(res.body.data.token).toMatch(/^eyJ/); // JWT format
    expect(res.body.data.user.email).toBe(TEST_USERS.admin.email);
    expect(res.body.data.user.username).toBe(TEST_USERS.admin.username);
    expect(res.body.data.user.permissions).toContain('admin:assign_roles');
    expect(res.body.data.user.permissions).toContain('dashboard:mje');
    // Password should never be returned
    expect(res.body.data.user.password).toBeUndefined();
  });

  it('returns 401 for wrong password', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: TEST_USERS.admin.email,
        password: 'wrong-password',
      });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('returns 401 for non-existent user', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: 'nonexistent@test.com',
        password: 'whatever',
      });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('returns 400 when email is missing', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ password: 'TestPass123!' });

    expect(res.status).toBe(400);
  });

  it('returns 400 when password is missing', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: TEST_USERS.admin.email });

    expect(res.status).toBe(400);
  });

  it('login returns correct permissions for MJE user', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: TEST_USERS.mjeUser.email,
        password: TEST_USERS.mjeUser.password,
      });

    expect(res.status).toBe(200);
    expect(res.body.data.user.permissions).toContain('dashboard:mje');
    expect(res.body.data.user.permissions).not.toContain('dashboard:atr');
    expect(res.body.data.user.permissions).not.toContain('admin:assign_roles');
  });

  it('login returns correct permissions for no-perms user', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: TEST_USERS.noPermsUser.email,
        password: TEST_USERS.noPermsUser.password,
      });

    expect(res.status).toBe(200);
    expect(res.body.data.user.permissions).toContain('rag:confluence');
    expect(res.body.data.user.permissions).not.toContain('dashboard:mje');
  });
});
