import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app, initializeApp } from '../../helpers/app.js';
import { startMockServer, stopMockServer } from '../../mocks/server.js';
import { loginAs } from '../../setup/auth-helpers.js';
import { TEST_USERS } from '../../fixtures/users.js';

let atrToken: string;

beforeAll(async () => {
  startMockServer();
  await initializeApp();
  atrToken = await loginAs(TEST_USERS.atrUser.email, TEST_USERS.atrUser.password);

  return () => stopMockServer();
});

describe('ATR Analytics API', () => {
  describe('Authorization', () => {
    it('user with dashboard:atr can access ATR endpoints (not 403)', async () => {
      const endpoints = ['/api/atr/filters', '/api/atr/current-status', '/api/atr/key-callouts'];

      for (const endpoint of endpoints) {
        const res = await request(app)
          .get(endpoint)
          .set('Authorization', `Bearer ${atrToken}`);

        expect(res.status).not.toBe(403);
      }
    });

    it('MJE user cannot access ATR endpoints', async () => {
      const mjeToken = await loginAs(TEST_USERS.mjeUser.email, TEST_USERS.mjeUser.password);

      const res = await request(app)
        .get('/api/atr/filters')
        .set('Authorization', `Bearer ${mjeToken}`);

      expect(res.status).toBe(403);
    });

    it('unauthenticated request gets 401', async () => {
      const res = await request(app).get('/api/atr/filters');
      expect(res.status).toBe(401);
    });
  });
});
