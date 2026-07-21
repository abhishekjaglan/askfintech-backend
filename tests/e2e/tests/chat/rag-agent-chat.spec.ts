import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app, initializeApp } from '../../helpers/app.js';
import { startMockServer, stopMockServer } from '../../mocks/server.js';
import { loginAs } from '../../setup/auth-helpers.js';
import { TEST_USERS } from '../../fixtures/users.js';

let userToken: string;

beforeAll(async () => {
  startMockServer();
  await initializeApp();
  userToken = await loginAs(TEST_USERS.mjeUser.email, TEST_USERS.mjeUser.password);

  return () => stopMockServer();
});

describe('Chat API', () => {
  let conversationId: string;

  describe('POST /api/chat', () => {
    it('sends a message and receives AI response', async () => {
      const res = await request(app)
        .post('/api/chat')
        .set('Authorization', `Bearer ${userToken}`)
        .send({
          prompt: 'What are the month-end close procedures?',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toBeDefined();
      expect(res.body.data.answer).toBeDefined();

      if (res.body.data.conversationId) {
        conversationId = res.body.data.conversationId;
      }
    }, 30000);

    it('returns 401 without authentication', async () => {
      const res = await request(app)
        .post('/api/chat')
        .send({ prompt: 'test' });

      expect(res.status).toBe(401);
    });
  });
});

describe('Conversation API', () => {
  let testConversationId: string;

  describe('POST /api/conversations', () => {
    it('creates a new conversation', async () => {
      const res = await request(app)
        .post('/api/conversations')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ title: 'E2E Test Conversation' });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      testConversationId = res.body.data._id || res.body.data.id;
    });
  });

  describe('GET /api/conversations', () => {
    it('returns user conversations', async () => {
      const res = await request(app)
        .get('/api/conversations')
        .set('Authorization', `Bearer ${userToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toBeInstanceOf(Array);
    });
  });

  describe('GET /api/conversations/:id', () => {
    it('returns specific conversation', async () => {
      if (!testConversationId) return;

      const res = await request(app)
        .get(`/api/conversations/${testConversationId}`)
        .set('Authorization', `Bearer ${userToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.title).toBe('E2E Test Conversation');
    });
  });

  describe('PATCH /api/conversations/:id', () => {
    it('renames a conversation', async () => {
      if (!testConversationId) return;

      const res = await request(app)
        .patch(`/api/conversations/${testConversationId}`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ title: 'Renamed E2E Conversation' });

      expect(res.status).toBe(200);
      expect(res.body.data.title).toBe('Renamed E2E Conversation');
    });
  });

  describe('DELETE /api/conversations/:id', () => {
    it('soft-deletes a conversation', async () => {
      if (!testConversationId) return;

      const res = await request(app)
        .delete(`/api/conversations/${testConversationId}`)
        .set('Authorization', `Bearer ${userToken}`);

      expect(res.status).toBe(200);
    });
  });
});
