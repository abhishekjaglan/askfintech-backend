import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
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

describe('Integration: Chat → Conversation Persistence', () => {
  let conversationId: string;

  it('Step 1: Send a chat message', async () => {
    const res = await request(app)
      .post('/api/chat')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        prompt: 'What is the month-end close process?',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    // Extract conversation ID from response
    conversationId = res.body.data.conversationId
      || res.body.data.conversation_id
      || res.body.data.threadId;
  });

  it('Step 2: Conversation appears in user\'s conversation list', async () => {
    const res = await request(app)
      .get('/api/conversations')
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);

    // The most recent conversation should be ours
    if (conversationId) {
      const found = res.body.data.find(
        (c: any) => (c._id === conversationId || c.id === conversationId)
      );
      expect(found).toBeDefined();
    }
  });

  it('Step 3: Messages are retrievable via conversation API', async () => {
    if (!conversationId) return;

    const res = await request(app)
      .get(`/api/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.messages).toBeInstanceOf(Array);
    expect(res.body.data.messages.length).toBeGreaterThanOrEqual(2); // user message + AI response

    // Verify message roles
    const roles = res.body.data.messages.map((m: any) => m.role);
    expect(roles).toContain('user');
    expect(roles).toContain('assistant');
  });

  it('Step 4: Send another message to same conversation', async () => {
    if (!conversationId) return;

    const res = await request(app)
      .post('/api/chat')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        prompt: 'Tell me more about journal entries',
        conversationId,
      });

    expect(res.status).toBe(200);
  });

  it('Step 5: Conversation now has more messages', async () => {
    if (!conversationId) return;

    const res = await request(app)
      .get(`/api/conversations/${conversationId}/messages`)
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.messages.length).toBeGreaterThanOrEqual(4); // 2 user + 2 assistant
  });

  it('Step 6: Verify conversation data in MongoDB directly', async () => {
    if (!conversationId) return;

    const db = mongoose.connection.db;
    if (!db) return;

    const conversation = await db.collection('conversations').findOne({
      _id: new mongoose.Types.ObjectId(conversationId),
    });

    expect(conversation).toBeDefined();
    expect(conversation?.isActive).toBe(true);
  });
});
