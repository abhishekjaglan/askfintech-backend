import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app, initializeApp } from '../../helpers/app.js';
import { startMockServer, stopMockServer } from '../../mocks/server.js';
import { loginAs } from '../../setup/auth-helpers.js';
import { TEST_USERS } from '../../fixtures/users.js';

let mjeToken: string;
let adminToken: string;
let noPermsToken: string;

beforeAll(async () => {
  startMockServer();
  await initializeApp();
  mjeToken = await loginAs(TEST_USERS.mjeUser.email, TEST_USERS.mjeUser.password);
  adminToken = await loginAs(TEST_USERS.admin.email, TEST_USERS.admin.password);
  noPermsToken = await loginAs(TEST_USERS.noPermsUser.email, TEST_USERS.noPermsUser.password);

  return () => stopMockServer();
});

describe('MJE Analytics API', () => {
  describe('Authorization', () => {
    it('user with dashboard:mje can access MJE endpoints (not 403)', async () => {
      const endpoints = ['/api/mje/filters', '/api/mje/kpis', '/api/mje/top-accounts'];

      for (const endpoint of endpoints) {
        const res = await request(app)
          .get(endpoint)
          .set('Authorization', `Bearer ${mjeToken}`);

        expect(res.status).not.toBe(403);
      }
    });

    it('admin with dashboard:mje can access all MJE endpoints', async () => {
      const endpoints = ['/api/mje/filters', '/api/mje/kpis', '/api/mje/top-accounts'];

      for (const endpoint of endpoints) {
        const res = await request(app)
          .get(endpoint)
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status).not.toBe(403);
      }
    });

    it('user without dashboard:mje gets 403', async () => {
      const endpoints = ['/api/mje/filters', '/api/mje/kpis', '/api/mje/top-accounts'];

      for (const endpoint of endpoints) {
        const res = await request(app)
          .get(endpoint)
          .set('Authorization', `Bearer ${noPermsToken}`);

        expect(res.status).toBe(403);
      }
    });

    it('unauthenticated request gets 401', async () => {
      const res = await request(app).get('/api/mje/filters');
      expect(res.status).toBe(401);
    });
  });

  describe('GET /api/mje/last-refresh', () => {
    it('returns last data refresh timestamp', async () => {
      const res = await request(app)
        .get('/api/mje/last-refresh')
        .set('Authorization', `Bearer ${mjeToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });
});
