import { jest } from '@jest/globals';

jest.mock('../../repositories/userRepository', () => ({
  userRepository: {
    findByEmail: jest.fn(),
    create: jest.fn(),
    findByEmailWithPassword: jest.fn(),
    updateById: jest.fn(),
    findById: jest.fn(),
  }
}));

jest.mock('bcrypt', () => ({
  default: {
    hash: jest.fn(),
    compare: jest.fn(),
  },
  hash: jest.fn(),
  compare: jest.fn(),
}));

jest.mock('../../utils/jwt', () => ({
  generateToken: jest.fn().mockReturnValue('mock-jwt-token')
}));

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }
}));

import { authController } from '../../controllers/authController';
import { userRepository } from '../../repositories/userRepository';
import bcrypt from 'bcrypt';
import type { Request, Response } from 'express';

const mockReq = (body: Record<string, unknown> = {}, user?: Record<string, unknown>): Request =>
  ({ body, user } as unknown as Request);

const mockRes = (): Response => {
  const res = {} as Response;
  (res as any).status = jest.fn().mockReturnValue(res);
  (res as any).json = jest.fn().mockReturnValue(res);
  return res;
};

const mockUser = {
  _id: 'user123',
  username: 'testuser',
  email: 'test@example.com',
  firstName: 'Test',
  lastName: 'User',
  role: 'user',
  isActive: true,
  password: 'hashed_password',
  lastLogin: null,
};

beforeEach(() => jest.clearAllMocks());

describe('authController.signup', () => {
  it('returns 400 when username is missing', async () => {
    const req = mockReq({ email: 'a@b.com', password: 'secret' });
    const res = mockRes();

    await authController.signup(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Username, email, and password are required' })
    );
  });

  it('returns 400 when email is missing', async () => {
    const req = mockReq({ username: 'u', password: 'secret' });
    const res = mockRes();

    await authController.signup(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
  });

  it('returns 400 when password is missing', async () => {
    const req = mockReq({ username: 'u', email: 'a@b.com' });
    const res = mockRes();

    await authController.signup(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
  });

  it('returns 400 when user already exists', async () => {
    jest.mocked(userRepository.findByEmail).mockResolvedValue(mockUser as any);

    const req = mockReq({ username: 'u', email: 'test@example.com', password: 'secret' });
    const res = mockRes();

    await authController.signup(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'User already exists' })
    );
  });

  it('creates user and returns 201 on successful signup', async () => {
    jest.mocked(userRepository.findByEmail).mockResolvedValue(null);
    (bcrypt.hash as jest.Mock).mockResolvedValue('hashed_password' as never);
    jest.mocked(userRepository.create).mockResolvedValue(mockUser as any);

    const req = mockReq({ username: 'testuser', email: 'test@example.com', password: 'secret123' });
    const res = mockRes();

    await authController.signup(req, res);

    expect(bcrypt.hash).toHaveBeenCalled();
    expect(userRepository.create).toHaveBeenCalled();
    expect((res as any).status).toHaveBeenCalledWith(201);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, data: expect.objectContaining({ token: 'mock-jwt-token' }) })
    );
  });
});

describe('authController.login', () => {
  it('returns 400 when email is missing', async () => {
    const req = mockReq({ password: 'secret' });
    const res = mockRes();

    await authController.login(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
  });

  it('returns 400 when password is missing', async () => {
    const req = mockReq({ email: 'a@b.com' });
    const res = mockRes();

    await authController.login(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
  });

  it('returns 401 when user is not found', async () => {
    jest.mocked(userRepository.findByEmailWithPassword).mockResolvedValue(null);

    const req = mockReq({ email: 'notfound@example.com', password: 'secret' });
    const res = mockRes();

    await authController.login(req, res);

    expect((res as any).status).toHaveBeenCalledWith(401);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Invalid credentials' })
    );
  });

  it('returns 401 when account is deactivated', async () => {
    const inactiveUser = { ...mockUser, isActive: false };
    jest.mocked(userRepository.findByEmailWithPassword).mockResolvedValue(inactiveUser as any);

    const req = mockReq({ email: 'test@example.com', password: 'secret' });
    const res = mockRes();

    await authController.login(req, res);

    expect((res as any).status).toHaveBeenCalledWith(401);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Account is deactivated' })
    );
  });

  it('returns 401 when password is wrong', async () => {
    jest.mocked(userRepository.findByEmailWithPassword).mockResolvedValue(mockUser as any);
    (bcrypt.compare as jest.Mock).mockResolvedValue(false as never);

    const req = mockReq({ email: 'test@example.com', password: 'wrongpassword' });
    const res = mockRes();

    await authController.login(req, res);

    expect((res as any).status).toHaveBeenCalledWith(401);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Invalid credentials' })
    );
  });

  it('returns 200 and updates lastLogin on successful login', async () => {
    jest.mocked(userRepository.findByEmailWithPassword).mockResolvedValue(mockUser as any);
    (bcrypt.compare as jest.Mock).mockResolvedValue(true as never);
    jest.mocked(userRepository.updateById).mockResolvedValue(mockUser as any);

    const req = mockReq({ email: 'test@example.com', password: 'correctpassword' });
    const res = mockRes();

    await authController.login(req, res);

    expect(userRepository.updateById).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ lastLogin: expect.any(Date) })
    );
    expect((res as any).status).toHaveBeenCalledWith(200);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, data: expect.objectContaining({ token: 'mock-jwt-token' }) })
    );
  });
});

describe('authController.me', () => {
  it('returns 401 when no userId in req.user', async () => {
    const req = mockReq({});
    const res = mockRes();

    await authController.me(req, res);

    expect((res as any).status).toHaveBeenCalledWith(401);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'User not authenticated' })
    );
  });

  it('returns 404 when user is not found in repository', async () => {
    jest.mocked(userRepository.findById).mockResolvedValue(null);

    const req = mockReq({}, { userId: 'nonexistent' });
    const res = mockRes();

    await authController.me(req, res);

    expect((res as any).status).toHaveBeenCalledWith(404);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'User not found' })
    );
  });

  it('returns 200 with user data on success', async () => {
    jest.mocked(userRepository.findById).mockResolvedValue(mockUser as any);

    const req = mockReq({}, { userId: 'user123' });
    const res = mockRes();

    await authController.me(req, res);

    expect((res as any).status).toHaveBeenCalledWith(200);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, data: expect.objectContaining({ email: mockUser.email }) })
    );
  });

  it('returns 400 when repository throws during me', async () => {
    jest.mocked(userRepository.findById).mockRejectedValue(new Error('DB failure') as never);

    const req = mockReq({}, { userId: 'user123' });
    const res = mockRes();

    await authController.me(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false })
    );
  });
});

// =============================================================================
// Error path coverage for signup and login catch blocks
// =============================================================================

describe('authController.signup — catch block', () => {
  it('returns 400 when userRepository.create throws unexpectedly', async () => {
    jest.mocked(userRepository.findByEmail).mockResolvedValue(null);
    (bcrypt.hash as jest.Mock).mockResolvedValue('hashed_pw' as never);
    jest.mocked(userRepository.create).mockRejectedValue(
      new Error('Unexpected DB error') as never
    );

    const req = mockReq({ username: 'user', email: 'a@b.com', password: 'secret' });
    const res = mockRes();

    await authController.signup(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, message: 'Unexpected DB error' })
    );
  });

  it('returns fallback "Signup failed" when thrown error has no message', async () => {
    jest.mocked(userRepository.findByEmail).mockResolvedValue(null);
    (bcrypt.hash as jest.Mock).mockResolvedValue('hashed_pw' as never);
    jest.mocked(userRepository.create).mockRejectedValue(new Error() as never);

    const req = mockReq({ username: 'user', email: 'a@b.com', password: 'secret' });
    const res = mockRes();

    await authController.signup(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Signup failed' })
    );
  });
});

describe('authController.login — catch block', () => {
  it('returns 400 when userRepository.findByEmailWithPassword throws unexpectedly', async () => {
    jest.mocked(userRepository.findByEmailWithPassword).mockRejectedValue(
      new Error('Connection refused') as never
    );

    const req = mockReq({ email: 'a@b.com', password: 'secret' });
    const res = mockRes();

    await authController.login(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, message: 'Connection refused' })
    );
  });

  it('returns fallback "Login failed" when thrown error has no message', async () => {
    jest.mocked(userRepository.findByEmailWithPassword).mockRejectedValue(
      new Error() as never
    );

    const req = mockReq({ email: 'a@b.com', password: 'secret' });
    const res = mockRes();

    await authController.login(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Login failed' })
    );
  });
});

describe('authController.me — fallback message', () => {
  it('returns fallback "Failed to get user info" when thrown error has no message', async () => {
    jest.mocked(userRepository.findById).mockRejectedValue(new Error() as never);

    const req = mockReq({}, { userId: 'user123' });
    const res = mockRes();

    await authController.me(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Failed to get user info' })
    );
  });
});
