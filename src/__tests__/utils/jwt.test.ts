import { jest } from '@jest/globals';

jest.mock('../../utils/config', () => ({
  config: { jwt_secret: 'test-secret-key-for-testing' }
}));

import { generateToken, verifyToken } from '../../services/authService';
import type { JwtPayload } from '../../services/authService';

beforeEach(() => jest.clearAllMocks());

describe('generateToken', () => {
  it('returns a string token', () => {
    const token = generateToken('user123', 'test@example.com', 'user');
    expect(typeof token).toBe('string');
    expect(token.length).toBeGreaterThan(0);
  });

  it('creates a JWT with three parts separated by dots', () => {
    const token = generateToken('user123', 'test@example.com', 'user');
    const parts = token.split('.');
    expect(parts).toHaveLength(3);
  });

  it('generates different tokens for different users', () => {
    const token1 = generateToken('user1', 'user1@example.com', 'user');
    const token2 = generateToken('user2', 'user2@example.com', 'user');
    expect(token1).not.toBe(token2);
  });
});

describe('verifyToken', () => {
  it('successfully decodes a valid token', () => {
    const userId = 'user123';
    const email = 'test@example.com';
    const role = 'user';

    const token = generateToken(userId, email, role);
    const payload = verifyToken(token);

    expect(payload.userId).toBe(userId);
    expect(payload.email).toBe(email);
    expect(payload.role).toBe(role);
  });

  it('returns a JwtPayload with userId, email, and role fields', () => {
    const token = generateToken('abc', 'abc@test.com', 'admin');
    const payload: JwtPayload = verifyToken(token);

    expect(payload).toHaveProperty('userId');
    expect(payload).toHaveProperty('email');
    expect(payload).toHaveProperty('role');
  });

  it('throws on an invalid token string', () => {
    expect(() => verifyToken('invalid.token.string')).toThrow();
  });

  it('throws on a completely malformed token', () => {
    expect(() => verifyToken('notavalidtoken')).toThrow();
  });

  it('throws on empty string token', () => {
    expect(() => verifyToken('')).toThrow();
  });

  it('round-trips multiple roles correctly', () => {
    for (const role of ['user', 'admin', 'moderator']) {
      const token = generateToken('id', 'e@mail.com', role);
      const payload = verifyToken(token);
      expect(payload.role).toBe(role);
    }
  });
});
