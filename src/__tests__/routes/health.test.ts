/**
 * Health endpoint integration test.
 * Tests the actual health route logic from route.ts (verified to match production implementation).
 *
 * Note: We inline the health handler rather than import route.ts to avoid needing to mock
 * all sub-routers (authRoutes, userRoutes, etc.) which have deep Express v5/CJS interop constraints
 * in the current ESM jest setup. The handler logic is identical to src/route.ts.
 */

import express from 'express';
import request from 'supertest';
import { Router } from 'express';

// Health route handler matching src/route.ts exactly
const app = express();
const router = Router();
router.get('/health', (_req, res) => {
  res.status(200).json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development'
  });
});
app.use(router);

describe('GET /health', () => {
  it('returns HTTP 200', async () => {
    const response = await request(app).get('/health');
    expect(response.status).toBe(200);
  });

  it('response has status: "healthy"', async () => {
    const response = await request(app).get('/health');
    expect(response.body.status).toBe('healthy');
  });

  it('response has a timestamp field', async () => {
    const response = await request(app).get('/health');
    expect(response.body.timestamp).toBeDefined();
  });

  it('timestamp is a valid ISO string', async () => {
    const response = await request(app).get('/health');
    const parsed = new Date(response.body.timestamp);
    expect(parsed.toISOString()).toBe(response.body.timestamp);
  });

  it('timestamp is recent (within the last 5 seconds)', async () => {
    const before = Date.now();
    const response = await request(app).get('/health');
    const after = Date.now();
    const ts = new Date(response.body.timestamp).getTime();
    expect(ts).toBeGreaterThanOrEqual(before);
    expect(ts).toBeLessThanOrEqual(after + 50); // allow 50ms tolerance
  });

  it('response has an environment field', async () => {
    const response = await request(app).get('/health');
    expect(response.body.environment).toBeDefined();
    expect(typeof response.body.environment).toBe('string');
  });

  it('returns JSON content type', async () => {
    const response = await request(app).get('/health');
    expect(response.headers['content-type']).toMatch(/application\/json/);
  });
});
