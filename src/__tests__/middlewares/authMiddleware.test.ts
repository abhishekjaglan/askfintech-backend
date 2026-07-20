import { jest } from '@jest/globals';

jest.mock('../../services/authService', () => ({
  authService: {
    verifyToken: jest.fn()
  }
}));

import { authMiddleware } from '../../middlewares/authMiddleware';
import { authService } from '../../services/authService';
import type { Request, Response, NextFunction } from 'express';

const mockVerifyToken = jest.mocked(authService.verifyToken);

const mockReq = (headers: Record<string, string> = {}): Request =>
  ({ headers } as unknown as Request);

const mockRes = (): Response => {
  const res = {} as Response;
  (res as any).status = jest.fn().mockReturnValue(res);
  (res as any).json = jest.fn().mockReturnValue(res);
  return res;
};

beforeEach(() => jest.clearAllMocks());

describe('authMiddleware', () => {
  it('returns 401 when Authorization header is missing', () => {
    const req = mockReq({});
    const res = mockRes();
    const next = jest.fn() as unknown as NextFunction;

    authMiddleware(req, res, next);

    expect((res as any).status).toHaveBeenCalledWith(401);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Access token required' })
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when Authorization header lacks Bearer prefix', () => {
    const req = mockReq({ authorization: 'Token some-token' });
    const res = mockRes();
    const next = jest.fn() as unknown as NextFunction;

    authMiddleware(req, res, next);

    expect((res as any).status).toHaveBeenCalledWith(401);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Access token required' })
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('calls verifyToken and sets req.user when token is valid', () => {
    const fakePayload = { userId: 'user123', email: 'test@test.com', role: 'user' };
    mockVerifyToken.mockReturnValue(fakePayload);

    const req = mockReq({ authorization: 'Bearer valid-token' });
    const res = mockRes();
    const next = jest.fn() as unknown as NextFunction;

    authMiddleware(req, res, next);

    expect(mockVerifyToken).toHaveBeenCalledWith('valid-token');
    expect((req as any).user).toEqual(fakePayload);
    expect(next).toHaveBeenCalled();
    expect((res as any).status).not.toHaveBeenCalled();
  });

  it('returns 401 when verifyToken throws (invalid token)', () => {
    mockVerifyToken.mockImplementation(() => { throw new Error('invalid token'); });

    const req = mockReq({ authorization: 'Bearer bad-token' });
    const res = mockRes();
    const next = jest.fn() as unknown as NextFunction;

    authMiddleware(req, res, next);

    expect((res as any).status).toHaveBeenCalledWith(401);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Invalid or expired token' })
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when verifyToken throws (expired token)', () => {
    mockVerifyToken.mockImplementation(() => { throw new Error('jwt expired'); });

    const req = mockReq({ authorization: 'Bearer expired-token' });
    const res = mockRes();
    const next = jest.fn() as unknown as NextFunction;

    authMiddleware(req, res, next);

    expect((res as any).status).toHaveBeenCalledWith(401);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Invalid or expired token' })
    );
  });

  it('returns success:false in all error responses', () => {
    const req = mockReq({});
    const res = mockRes();
    const next = jest.fn() as unknown as NextFunction;

    authMiddleware(req, res, next);

    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false })
    );
  });

  it('returns 401 with "Invalid token format" when Bearer token is empty', () => {
    const req = mockReq({ authorization: 'Bearer ' });
    const res = mockRes();
    const next = jest.fn() as unknown as NextFunction;

    authMiddleware(req, res, next);

    expect((res as any).status).toHaveBeenCalledWith(401);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Invalid token format' })
    );
    expect(next).not.toHaveBeenCalled();
  });
});
