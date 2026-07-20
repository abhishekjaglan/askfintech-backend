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

describe('Scheduler API', () => {
  describe('GET /api/scheduler/jobs', () => {
    it('returns all cron jobs', async () => {
      const res = await request(app)
        .get('/api/scheduler/jobs')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toBeInstanceOf(Array);
      expect(res.body.data.length).toBeGreaterThan(0);

      const jobNames = res.body.data.map((j: any) => j.job_name);
      expect(jobNames).toContain('CLOSE_TASK_SYNC');
      expect(jobNames).toContain('MJE_INCREMENTAL');
    });
  });

  describe('GET /api/scheduler/jobs/:jobName', () => {
    it('returns specific job details', async () => {
      const res = await request(app)
        .get('/api/scheduler/jobs/CLOSE_TASK_SYNC')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.cron_expression).toBeDefined();
      expect(res.body.data.is_enabled).toBe(true);
    });
  });

  describe('PATCH /api/scheduler/jobs/:jobName', () => {
    it('updates a cron schedule', async () => {
      const res = await request(app)
        .patch('/api/scheduler/jobs/CLOSE_TASK_SYNC')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ cron_expression: '*/15 * * * *' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      // Verify the change
      const getRes = await request(app)
        .get('/api/scheduler/jobs/CLOSE_TASK_SYNC')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(getRes.body.data.cron_expression).toBe('*/15 * * * *');

      // Cleanup: reset
      await request(app)
        .patch('/api/scheduler/jobs/CLOSE_TASK_SYNC')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ cron_expression: '*/10 * * * *' });
    });

    it('non-admin cannot update schedules', async () => {
      const mjeToken = await loginAs(TEST_USERS.mjeUser.email, TEST_USERS.mjeUser.password);

      const res = await request(app)
        .patch('/api/scheduler/jobs/CLOSE_TASK_SYNC')
        .set('Authorization', `Bearer ${mjeToken}`)
        .send({ cron_expression: '*/5 * * * *' });

      expect(res.status).toBe(403);
    });
  });
});
