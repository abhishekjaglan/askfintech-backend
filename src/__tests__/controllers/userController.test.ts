import { jest } from '@jest/globals';

jest.mock('../../services/userService', () => ({
  userService: {
    createUser: jest.fn(),
    getUserById: jest.fn(),
    getAllUsers: jest.fn(),
    updateUser: jest.fn(),
    deleteUser: jest.fn(),
    changePassword: jest.fn(),
    deactivateUser: jest.fn(),
    activateUser: jest.fn(),
  }
}));

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }
}));

import { userController } from '../../controllers/userController';
import { userService } from '../../services/userService';
import type { Request, Response } from 'express';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const mockReq = (
  body: Record<string, unknown> = {},
  params: Record<string, string> = {},
): Request => ({ body, params } as unknown as Request);

const mockRes = (): Response => {
  const res = {} as Response;
  (res as any).status = jest.fn().mockReturnValue(res);
  (res as any).json = jest.fn().mockReturnValue(res);
  return res;
};

const makeUser = (overrides: Record<string, unknown> = {}) => ({
  _id: 'user-id-1',
  username: 'testuser',
  email: 'test@example.com',
  password: 'hashed-pw',
  role: 'user',
  isActive: true,
  toObject: function () {
    const { toObject: _ignore, ...rest } = this as any;
    return { ...rest, ...overrides };
  },
  ...overrides,
});

beforeEach(() => jest.clearAllMocks());

// ---------------------------------------------------------------------------
// createUser
// ---------------------------------------------------------------------------

describe('createUser', () => {
  it('returns 201 with user data on success', async () => {
    const user = makeUser();
    (userService.createUser as jest.MockedFunction<any>).mockResolvedValue(user);

    const req = mockReq({ username: 'testuser', email: 'test@example.com', password: 'pass' });
    const res = mockRes();

    await userController.createUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(201);
    const jsonArg = (res as any).json.mock.calls[0][0];
    expect(jsonArg.success).toBe(true);
    expect(jsonArg.data).not.toHaveProperty('password');
  });

  it('returns 400 when userService throws', async () => {
    (userService.createUser as jest.MockedFunction<any>).mockRejectedValue(
      new Error('Email already exists')
    );

    const req = mockReq({ email: 'dup@example.com', password: 'pw' });
    const res = mockRes();

    await userController.createUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    const jsonArg = (res as any).json.mock.calls[0][0];
    expect(jsonArg.success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// getUserById
// ---------------------------------------------------------------------------

describe('getUserById', () => {
  it('returns 200 with user when found', async () => {
    const user = makeUser();
    (userService.getUserById as jest.MockedFunction<any>).mockResolvedValue(user);

    const req = mockReq({}, { id: 'user-id-1' });
    const res = mockRes();

    await userController.getUserById(req, res);

    expect((res as any).status).toHaveBeenCalledWith(200);
    const jsonArg = (res as any).json.mock.calls[0][0];
    expect(jsonArg.success).toBe(true);
    expect(jsonArg.data).not.toHaveProperty('password');
  });

  it('returns 404 when user not found', async () => {
    (userService.getUserById as jest.MockedFunction<any>).mockResolvedValue(null);

    const req = mockReq({}, { id: 'nonexistent' });
    const res = mockRes();

    await userController.getUserById(req, res);

    expect((res as any).status).toHaveBeenCalledWith(404);
    const jsonArg = (res as any).json.mock.calls[0][0];
    expect(jsonArg.success).toBe(false);
  });

  it('returns 400 when id param is missing', async () => {
    const req = mockReq({}, {});
    const res = mockRes();

    await userController.getUserById(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    const jsonArg = (res as any).json.mock.calls[0][0];
    expect(jsonArg.success).toBe(false);
  });

  it('returns 400 on service error', async () => {
    (userService.getUserById as jest.MockedFunction<any>).mockRejectedValue(
      new Error('DB error')
    );

    const req = mockReq({}, { id: 'user-id-1' });
    const res = mockRes();

    await userController.getUserById(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
  });
});

// ---------------------------------------------------------------------------
// getAllUsers
// ---------------------------------------------------------------------------

describe('getAllUsers', () => {
  it('returns 200 with list of users without passwords', async () => {
    const users = [makeUser({ _id: '1' }), makeUser({ _id: '2', username: 'user2' })];
    (userService.getAllUsers as jest.MockedFunction<any>).mockResolvedValue(users);

    const req = mockReq();
    const res = mockRes();

    await userController.getAllUsers(req, res);

    expect((res as any).status).toHaveBeenCalledWith(200);
    const jsonArg = (res as any).json.mock.calls[0][0];
    expect(jsonArg.success).toBe(true);
    expect(jsonArg.count).toBe(2);
    jsonArg.data.forEach((u: any) => expect(u).not.toHaveProperty('password'));
  });

  it('returns 500 on service error', async () => {
    (userService.getAllUsers as jest.MockedFunction<any>).mockRejectedValue(
      new Error('DB error')
    );

    const req = mockReq();
    const res = mockRes();

    await userController.getAllUsers(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
    const jsonArg = (res as any).json.mock.calls[0][0];
    expect(jsonArg.success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// updateUser
// ---------------------------------------------------------------------------

describe('updateUser', () => {
  it('returns 200 on successful update', async () => {
    const updatedUser = makeUser({ username: 'updated' });
    (userService.updateUser as jest.MockedFunction<any>).mockResolvedValue(updatedUser);

    const req = mockReq({ username: 'updated' }, { id: 'user-id-1' });
    const res = mockRes();

    await userController.updateUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(200);
    const jsonArg = (res as any).json.mock.calls[0][0];
    expect(jsonArg.success).toBe(true);
    expect(jsonArg.data).not.toHaveProperty('password');
  });

  it('returns 404 when user to update not found', async () => {
    (userService.updateUser as jest.MockedFunction<any>).mockResolvedValue(null);

    const req = mockReq({ username: 'x' }, { id: 'nonexistent' });
    const res = mockRes();

    await userController.updateUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(404);
  });

  it('returns 400 when id param is missing', async () => {
    const req = mockReq({ username: 'x' }, {});
    const res = mockRes();

    await userController.updateUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
  });
});

// ---------------------------------------------------------------------------
// deleteUser
// ---------------------------------------------------------------------------

describe('deleteUser', () => {
  it('returns 200 on successful deletion', async () => {
    (userService.deleteUser as jest.MockedFunction<any>).mockResolvedValue(true);

    const req = mockReq({}, { id: 'user-id-1' });
    const res = mockRes();

    await userController.deleteUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(200);
    const jsonArg = (res as any).json.mock.calls[0][0];
    expect(jsonArg.success).toBe(true);
  });

  it('returns 404 when user not found for deletion', async () => {
    (userService.deleteUser as jest.MockedFunction<any>).mockResolvedValue(false);

    const req = mockReq({}, { id: 'nonexistent' });
    const res = mockRes();

    await userController.deleteUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(404);
  });

  it('returns 400 when id param is missing', async () => {
    const req = mockReq({}, {});
    const res = mockRes();

    await userController.deleteUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
  });
});

// ---------------------------------------------------------------------------
// changePassword
// ---------------------------------------------------------------------------

describe('changePassword', () => {
  it('returns 200 on successful password change', async () => {
    const user = makeUser();
    (userService.changePassword as jest.MockedFunction<any>).mockResolvedValue(user);

    const req = mockReq({ newPassword: 'newPass123' }, { id: 'user-id-1' });
    const res = mockRes();

    await userController.changePassword(req, res);

    expect((res as any).status).toHaveBeenCalledWith(200);
    const jsonArg = (res as any).json.mock.calls[0][0];
    expect(jsonArg.success).toBe(true);
  });

  it('returns 400 when newPassword is missing', async () => {
    const req = mockReq({}, { id: 'user-id-1' });
    const res = mockRes();

    await userController.changePassword(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
  });

  it('returns 400 when id param is missing', async () => {
    const req = mockReq({ newPassword: 'newPass123' }, {});
    const res = mockRes();

    await userController.changePassword(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
  });

  it('returns 404 when user not found', async () => {
    (userService.changePassword as jest.MockedFunction<any>).mockResolvedValue(null);

    const req = mockReq({ newPassword: 'newPass123' }, { id: 'nonexistent' });
    const res = mockRes();

    await userController.changePassword(req, res);

    expect((res as any).status).toHaveBeenCalledWith(404);
  });
});

// ---------------------------------------------------------------------------
// deactivateUser
// ---------------------------------------------------------------------------

describe('deactivateUser', () => {
  it('returns 200 on successful deactivation', async () => {
    const user = makeUser({ isActive: false });
    (userService.deactivateUser as jest.MockedFunction<any>).mockResolvedValue(user);

    const req = mockReq({}, { id: 'user-id-1' });
    const res = mockRes();

    await userController.deactivateUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(200);
    expect((res as any).json.mock.calls[0][0].success).toBe(true);
  });

  it('returns 404 when user not found', async () => {
    (userService.deactivateUser as jest.MockedFunction<any>).mockResolvedValue(null);

    const req = mockReq({}, { id: 'nonexistent' });
    const res = mockRes();

    await userController.deactivateUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(404);
  });

  it('returns 400 when id is missing', async () => {
    const req = mockReq({}, {});
    const res = mockRes();

    await userController.deactivateUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
  });
});

// ---------------------------------------------------------------------------
// activateUser
// ---------------------------------------------------------------------------

describe('activateUser', () => {
  it('returns 200 on successful activation', async () => {
    const user = makeUser({ isActive: true });
    (userService.activateUser as jest.MockedFunction<any>).mockResolvedValue(user);

    const req = mockReq({}, { id: 'user-id-1' });
    const res = mockRes();

    await userController.activateUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(200);
    expect((res as any).json.mock.calls[0][0].success).toBe(true);
  });

  it('returns 404 when user not found', async () => {
    (userService.activateUser as jest.MockedFunction<any>).mockResolvedValue(null);

    const req = mockReq({}, { id: 'nonexistent' });
    const res = mockRes();

    await userController.activateUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(404);
  });

  it('returns 400 when id is missing', async () => {
    const req = mockReq({}, {});
    const res = mockRes();

    await userController.activateUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
  });
});

// =============================================================================
// Catch-block coverage for all controller methods
// =============================================================================

describe('userController catch-block paths', () => {
  it('updateUser — returns 400 when service throws', async () => {
    (userService.updateUser as jest.MockedFunction<any>).mockRejectedValue(
      new Error('Update failed')
    );
    const req = mockReq({ username: 'x' }, { id: 'user-id-1' });
    const res = mockRes();

    await userController.updateUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json.mock.calls[0][0].success).toBe(false);
  });

  it('updateUser — returns fallback message when error has no message', async () => {
    (userService.updateUser as jest.MockedFunction<any>).mockRejectedValue(
      new Error()
    );
    const req = mockReq({ username: 'x' }, { id: 'user-id-1' });
    const res = mockRes();

    await userController.updateUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json.mock.calls[0][0].message).toBe('Failed to update user');
  });

  it('deleteUser — returns 400 when service throws', async () => {
    (userService.deleteUser as jest.MockedFunction<any>).mockRejectedValue(
      new Error('Delete failed')
    );
    const req = mockReq({}, { id: 'user-id-1' });
    const res = mockRes();

    await userController.deleteUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json.mock.calls[0][0].success).toBe(false);
  });

  it('deleteUser — returns fallback message when error has no message', async () => {
    (userService.deleteUser as jest.MockedFunction<any>).mockRejectedValue(new Error());
    const req = mockReq({}, { id: 'user-id-1' });
    const res = mockRes();

    await userController.deleteUser(req, res);

    expect((res as any).json.mock.calls[0][0].message).toBe('Failed to delete user');
  });

  it('changePassword — returns 400 when service throws', async () => {
    (userService.changePassword as jest.MockedFunction<any>).mockRejectedValue(
      new Error('Change password failed')
    );
    const req = mockReq({ newPassword: 'newpass123' }, { id: 'user-id-1' });
    const res = mockRes();

    await userController.changePassword(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json.mock.calls[0][0].success).toBe(false);
  });

  it('changePassword — returns fallback message when error has no message', async () => {
    (userService.changePassword as jest.MockedFunction<any>).mockRejectedValue(new Error());
    const req = mockReq({ newPassword: 'newpass123' }, { id: 'user-id-1' });
    const res = mockRes();

    await userController.changePassword(req, res);

    expect((res as any).json.mock.calls[0][0].message).toBe('Failed to change password');
  });

  it('deactivateUser — returns 400 when service throws', async () => {
    (userService.deactivateUser as jest.MockedFunction<any>).mockRejectedValue(
      new Error('Deactivate failed')
    );
    const req = mockReq({}, { id: 'user-id-1' });
    const res = mockRes();

    await userController.deactivateUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json.mock.calls[0][0].success).toBe(false);
  });

  it('deactivateUser — returns fallback message when error has no message', async () => {
    (userService.deactivateUser as jest.MockedFunction<any>).mockRejectedValue(new Error());
    const req = mockReq({}, { id: 'user-id-1' });
    const res = mockRes();

    await userController.deactivateUser(req, res);

    expect((res as any).json.mock.calls[0][0].message).toBe('Failed to deactivate user');
  });

  it('activateUser — returns 400 when service throws', async () => {
    (userService.activateUser as jest.MockedFunction<any>).mockRejectedValue(
      new Error('Activate failed')
    );
    const req = mockReq({}, { id: 'user-id-1' });
    const res = mockRes();

    await userController.activateUser(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json.mock.calls[0][0].success).toBe(false);
  });

  it('activateUser — returns fallback message when error has no message', async () => {
    (userService.activateUser as jest.MockedFunction<any>).mockRejectedValue(new Error());
    const req = mockReq({}, { id: 'user-id-1' });
    const res = mockRes();

    await userController.activateUser(req, res);

    expect((res as any).json.mock.calls[0][0].message).toBe('Failed to activate user');
  });

  it('createUser — returns fallback message when error has no message', async () => {
    (userService.createUser as jest.MockedFunction<any>).mockRejectedValue(new Error());
    const req = mockReq({ username: 'u', email: 'a@b.com', password: 'pw' });
    const res = mockRes();

    await userController.createUser(req, res);

    expect((res as any).json.mock.calls[0][0].message).toBe('Failed to create user');
  });

  it('getUserById — returns fallback message when error has no message', async () => {
    (userService.getUserById as jest.MockedFunction<any>).mockRejectedValue(new Error());
    const req = mockReq({}, { id: 'user-id-1' });
    const res = mockRes();

    await userController.getUserById(req, res);

    expect((res as any).json.mock.calls[0][0].message).toBe('Failed to get user');
  });

  it('getAllUsers — returns fallback message when error has no message', async () => {
    (userService.getAllUsers as jest.MockedFunction<any>).mockRejectedValue(new Error());
    const req = mockReq();
    const res = mockRes();

    await userController.getAllUsers(req, res);

    expect((res as any).json.mock.calls[0][0].message).toBe('Failed to get users');
  });
});
