import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app, initializeApp } from '../../helpers/app.js';
import { startMockServer, stopMockServer } from '../../mocks/server.js';
import { loginAs } from '../../setup/auth-helpers.js';
import { TEST_USERS } from '../../fixtures/users.js';

let jiraToken: string;
let noPermsToken: string;

beforeAll(async () => {
  startMockServer();
  await initializeApp();
  jiraToken = await loginAs(TEST_USERS.jiraUser.email, TEST_USERS.jiraUser.password);
  noPermsToken = await loginAs(TEST_USERS.noPermsUser.email, TEST_USERS.noPermsUser.password);

  return () => stopMockServer();
});

describe('Jira Intake API', () => {
  describe('GET /api/jira-intake/metadata', () => {
    it('returns form metadata (components, priorities)', async () => {
      const res = await request(app)
        .get('/api/jira-intake/metadata')
        .set('Authorization', `Bearer ${jiraToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.components).toBeInstanceOf(Array);
      expect(res.body.data.priorities).toBeInstanceOf(Array);
    });

    it('returns 403 without jira_intake:submit permission', async () => {
      const res = await request(app)
        .get('/api/jira-intake/metadata')
        .set('Authorization', `Bearer ${noPermsToken}`);

      expect(res.status).toBe(403);
    });
  });

  describe('POST /api/jira-intake/issues', () => {
    it('creates a Jira issue', async () => {
      const res = await request(app)
        .post('/api/jira-intake/issues')
        .set('Authorization', `Bearer ${jiraToken}`)
        .send({
          summary: 'E2E Test Issue',
          componentId: '10002',
          componentName: 'Backend',
          requestDetails: 'Created by E2E test suite for validation',
          businessJustification: 'Required for E2E testing coverage',
          priorityId: '3',
          priorityName: 'Medium',
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.key).toBeDefined();
    });

    it('returns 400 with missing required fields', async () => {
      const res = await request(app)
        .post('/api/jira-intake/issues')
        .set('Authorization', `Bearer ${jiraToken}`)
        .send({
          summary: 'Missing fields',
        });

      expect(res.status).toBe(400);
    });

    it('returns 403 without permission', async () => {
      const res = await request(app)
        .post('/api/jira-intake/issues')
        .set('Authorization', `Bearer ${noPermsToken}`)
        .send({
          summary: 'Should not create',
          componentId: '10002',
          requestDetails: 'Unauthorized attempt',
          businessJustification: 'None',
          priorityId: '3',
        });

      expect(res.status).toBe(403);
    });
  });

  describe('GET /api/jira-intake/mine', () => {
    it('returns user submissions', async () => {
      const res = await request(app)
        .get('/api/jira-intake/mine')
        .set('Authorization', `Bearer ${jiraToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toBeInstanceOf(Array);
    });
  });
});
