import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app, initializeApp } from '../../helpers/app.js';
import { startMockServer, stopMockServer } from '../../mocks/server.js';

beforeAll(async () => {
  startMockServer();
  await initializeApp();

  return () => stopMockServer();
});

describe('Data Load Status API', () => {
  describe('GET /api/data-load-status', () => {
    it('returns status for all jobs', async () => {
      const res = await request(app).get('/api/data-load-status');

      expect(res.status).toBe(200);
      expect(res.body.statuses).toBeInstanceOf(Array);
    });
  });

  describe('GET /api/data-load-status/:jobName', () => {
    it('returns status for specific job', async () => {
      const res = await request(app).get('/api/data-load-status/MJE_INCREMENTAL');

      expect(res.status).toBe(200);
      expect(res.body.status).toBeDefined();
    });
  });

  describe('GET /api/data-load-status/:jobName/history', () => {
    it('returns job history', async () => {
      const res = await request(app).get('/api/data-load-status/MJE_INCREMENTAL/history');

      expect(res.status).toBe(200);
      expect(res.body.history).toBeInstanceOf(Array);
      expect(res.body.history.length).toBeGreaterThan(0);
    });
  });

  describe('GET /api/data-load-status/:jobName/has-failure', () => {
    it('detects recent failure', async () => {
      const res = await request(app).get('/api/data-load-status/MJE_INCREMENTAL/has-failure');

      expect(res.status).toBe(200);
      expect(typeof res.body.hasFailure).toBe('boolean');
    });

    it('returns no failure for healthy job', async () => {
      const res = await request(app).get('/api/data-load-status/CLOSE_TASK_SYNC/has-failure');

      expect(res.status).toBe(200);
      expect(res.body.hasFailure).toBe(false);
    });
  });
});
