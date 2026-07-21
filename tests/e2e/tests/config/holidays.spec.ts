import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app, initializeApp } from '../../helpers/app.js';
import { startMockServer, stopMockServer } from '../../mocks/server.js';

beforeAll(async () => {
  startMockServer();
  await initializeApp();

  return () => stopMockServer();
});

describe('Config API', () => {
  describe('GET /api/config/holidays', () => {
    it('returns holidays for current year', async () => {
      const res = await request(app).get('/api/config/holidays');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });

  describe('GET /api/config/holidays/years', () => {
    it('returns available years', async () => {
      const res = await request(app).get('/api/config/holidays/years');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });

  describe('GET /api/config/business-days', () => {
    it('returns business day info', async () => {
      const res = await request(app)
        .get('/api/config/business-days')
        .query({ year: 2026, month: 4 });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });
});

describe('Health API', () => {
  it('GET /api/health returns 200', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
  });
});
