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

describe('User CRUD API', () => {
  let createdUserId: string;

  describe('GET /api/users', () => {
    it('returns all users', async () => {
      const res = await request(app)
        .get('/api/users')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toBeInstanceOf(Array);
      expect(res.body.data.length).toBeGreaterThanOrEqual(5); // Our test users
    });
  });

  describe('POST /api/users', () => {
    it('creates a new user', async () => {
      const uniqueId = Date.now().toString().slice(-6);
      const res = await request(app)
        .post('/api/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          username: `e2ecrud${uniqueId}`,
          email: `e2ecrud${uniqueId}@test.com`,
          password: 'CrudTest123!',
          firstName: 'CRUD',
          lastName: 'Test',
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      createdUserId = res.body.data._id || res.body.data.id;
    });
  });

  describe('GET /api/users/:id', () => {
    it('returns specific user', async () => {
      if (!createdUserId) return;

      const res = await request(app)
        .get(`/api/users/${createdUserId}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.firstName).toBe('CRUD');
    });
  });

  describe('PATCH /api/users/:id', () => {
    it('updates user fields', async () => {
      if (!createdUserId) return;

      const res = await request(app)
        .patch(`/api/users/${createdUserId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ firstName: 'Updated' });

      expect(res.status).toBe(200);
      expect(res.body.data.firstName).toBe('Updated');
    });
  });

  describe('PATCH /api/users/:id/deactivate', () => {
    it('deactivates a user', async () => {
      if (!createdUserId) return;

      const res = await request(app)
        .patch(`/api/users/${createdUserId}/deactivate`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });

  describe('PATCH /api/users/:id/activate', () => {
    it('reactivates a user', async () => {
      if (!createdUserId) return;

      const res = await request(app)
        .patch(`/api/users/${createdUserId}/activate`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });

  describe('DELETE /api/users/:id', () => {
    it('deletes a user', async () => {
      if (!createdUserId) return;

      const res = await request(app)
        .delete(`/api/users/${createdUserId}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);

      // Verify user is gone
      const getRes = await request(app)
        .get(`/api/users/${createdUserId}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(getRes.status).toBe(404);
    });
  });
});
