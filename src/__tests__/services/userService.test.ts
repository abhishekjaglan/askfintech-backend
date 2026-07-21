import { jest } from '@jest/globals';

jest.mock('../../repositories/userRepository', () => ({
  userRepository: {
    create: jest.fn(),
    findById: jest.fn(),
    findAll: jest.fn(),
    updateById: jest.fn(),
    deleteById: jest.fn(),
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

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }
}));

import { userService } from '../../services/userService';
import { userRepository } from '../../repositories/userRepository';
import bcrypt from 'bcrypt';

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

describe('userService.createUser', () => {
  it('throws when username is missing', async () => {
    await expect(
      userService.createUser({ username: '', email: 'a@b.com', password: 'secret' })
    ).rejects.toThrow('Username, email, and password are required');
  });

  it('throws when email is missing', async () => {
    await expect(
      userService.createUser({ username: 'user', email: '', password: 'secret' })
    ).rejects.toThrow('Username, email, and password are required');
  });

  it('throws when password is missing', async () => {
    await expect(
      userService.createUser({ username: 'user', email: 'a@b.com', password: '' })
    ).rejects.toThrow('Username, email, and password are required');
  });

  it('hashes password and creates user with lowercased email', async () => {
    (bcrypt.hash as jest.Mock).mockResolvedValue('hashed_pass' as never);
    jest.mocked(userRepository.create).mockResolvedValue(mockUser as any);

    const result = await userService.createUser({
      username: 'testuser',
      email: 'TEST@EXAMPLE.COM',
      password: 'secret123',
    });

    expect(bcrypt.hash).toHaveBeenCalledWith('secret123', 10);
    expect(userRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'test@example.com', password: 'hashed_pass' })
    );
    expect(result).toEqual(mockUser);
  });

  it('throws wrapped error when repository fails', async () => {
    (bcrypt.hash as jest.Mock).mockResolvedValue('hashed' as never);
    jest.mocked(userRepository.create).mockRejectedValue(new Error('DB error') as never);

    await expect(
      userService.createUser({ username: 'u', email: 'a@b.com', password: 'secret' })
    ).rejects.toThrow('Failed to create user');
  });
});

describe('userService.getUserById', () => {
  it('returns user from repository', async () => {
    jest.mocked(userRepository.findById).mockResolvedValue(mockUser as any);

    const result = await userService.getUserById('user123');

    expect(userRepository.findById).toHaveBeenCalledWith('user123');
    expect(result).toEqual(mockUser);
  });

  it('returns null when user does not exist', async () => {
    jest.mocked(userRepository.findById).mockResolvedValue(null);

    const result = await userService.getUserById('nonexistent');

    expect(result).toBeNull();
  });

  it('throws wrapped error when repository fails', async () => {
    jest.mocked(userRepository.findById).mockRejectedValue(new Error('DB error') as never);

    await expect(userService.getUserById('user123')).rejects.toThrow('Failed to get user');
  });
});

describe('userService.getAllUsers', () => {
  it('returns array of users', async () => {
    jest.mocked(userRepository.findAll).mockResolvedValue([mockUser] as any);

    const result = await userService.getAllUsers();

    expect(Array.isArray(result)).toBe(true);
    expect(result).toHaveLength(1);
  });

  it('returns empty array when no users exist', async () => {
    jest.mocked(userRepository.findAll).mockResolvedValue([]);

    const result = await userService.getAllUsers();

    expect(result).toEqual([]);
  });
});

describe('userService.updateUser', () => {
  it('throws wrapped error when user is not found', async () => {
    jest.mocked(userRepository.findById).mockResolvedValue(null);

    await expect(userService.updateUser('nonexistent', { username: 'new' })).rejects.toThrow(
      'User not found'
    );
  });

  it('normalizes email to lowercase', async () => {
    jest.mocked(userRepository.findById).mockResolvedValue(mockUser as any);
    jest.mocked(userRepository.updateById).mockResolvedValue({ ...mockUser, email: 'new@example.com' } as any);

    await userService.updateUser('user123', { email: 'NEW@EXAMPLE.COM' });

    expect(userRepository.updateById).toHaveBeenCalledWith(
      'user123',
      expect.objectContaining({ email: 'new@example.com' })
    );
  });

  it('updates user and returns updated user', async () => {
    const updatedUser = { ...mockUser, username: 'updated' };
    jest.mocked(userRepository.findById).mockResolvedValue(mockUser as any);
    jest.mocked(userRepository.updateById).mockResolvedValue(updatedUser as any);

    const result = await userService.updateUser('user123', { username: 'updated' });

    expect(result).toEqual(updatedUser);
  });
});

describe('userService.deleteUser', () => {
  it('throws wrapped error when user is not found', async () => {
    jest.mocked(userRepository.findById).mockResolvedValue(null);

    await expect(userService.deleteUser('nonexistent')).rejects.toThrow('User not found');
  });

  it('calls deleteById and returns true on success', async () => {
    jest.mocked(userRepository.findById).mockResolvedValue(mockUser as any);
    jest.mocked(userRepository.deleteById).mockResolvedValue(true);

    const result = await userService.deleteUser('user123');

    expect(userRepository.deleteById).toHaveBeenCalledWith('user123');
    expect(result).toBe(true);
  });
});

describe('userService.changePassword', () => {
  it('throws when password is too short', async () => {
    await expect(userService.changePassword('user123', 'abc')).rejects.toThrow(
      'Password must be at least 6 characters long'
    );
  });

  it('throws when password is empty', async () => {
    await expect(userService.changePassword('user123', '')).rejects.toThrow(
      'Password must be at least 6 characters long'
    );
  });

  it('hashes password and calls updateById', async () => {
    (bcrypt.hash as jest.Mock).mockResolvedValue('new_hashed' as never);
    jest.mocked(userRepository.updateById).mockResolvedValue(mockUser as any);

    await userService.changePassword('user123', 'newpassword123');

    expect(bcrypt.hash).toHaveBeenCalledWith('newpassword123', 10);
    expect(userRepository.updateById).toHaveBeenCalledWith(
      'user123',
      expect.objectContaining({ password: 'new_hashed' })
    );
  });
});

describe('userService.deactivateUser', () => {
  it('calls updateById with isActive: false', async () => {
    const deactivatedUser = { ...mockUser, isActive: false };
    jest.mocked(userRepository.updateById).mockResolvedValue(deactivatedUser as any);

    const result = await userService.deactivateUser('user123');

    expect(userRepository.updateById).toHaveBeenCalledWith('user123', { isActive: false });
    expect(result?.isActive).toBe(false);
  });
});

describe('userService.activateUser', () => {
  it('calls updateById with isActive: true', async () => {
    jest.mocked(userRepository.updateById).mockResolvedValue(mockUser as any);

    const result = await userService.activateUser('user123');

    expect(userRepository.updateById).toHaveBeenCalledWith('user123', { isActive: true });
    expect(result?.isActive).toBe(true);
  });
});
