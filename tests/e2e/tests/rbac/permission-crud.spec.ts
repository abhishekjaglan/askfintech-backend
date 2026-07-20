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

describe('RBAC Permission CRUD', () => {
  it('lists all permissions in the catalog', async () => {
    const res = await request(app)
      .get('/api/rbac/permissions')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.permissions).toBeInstanceOf(Array);
    expect(res.body.data.permissions.length).toBeGreaterThanOrEqual(10);

    const permStrings = res.body.data.permissions.map((p: any) => `${p.module}:${p.feature}`);
    expect(permStrings).toContain('dashboard:mje');
    expect(permStrings).toContain('dashboard:atr');
    expect(permStrings).toContain('admin:assign_roles');
  });

  it('lists all users with their permissions', async () => {
    const res = await request(app)
      .get('/api/rbac/users')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.users).toBeInstanceOf(Array);
    expect(res.body.data.users.length).toBeGreaterThan(0);

    const adminUser = res.body.data.users.find((u: any) => u.email === TEST_USERS.admin.email);
    expect(adminUser).toBeDefined();
    expect(adminUser.permissions).toContain('admin:assign_roles');
  });

  it('gets specific user permissions', async () => {
    const usersRes = await request(app)
      .get('/api/rbac/users')
      .set('Authorization', `Bearer ${adminToken}`);

    const noPermsUser = usersRes.body.data.users.find(
      (u: any) => u.email === TEST_USERS.noPermsUser.email
    );
    expect(noPermsUser).toBeDefined();

    const res = await request(app)
      .get(`/api/rbac/users/${noPermsUser._id || noPermsUser.id}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.permissions).toContain('rag:confluence');
    expect(res.body.data.permissions).not.toContain('dashboard:mje');
  });

  it('grants a permission to a user', async () => {
    const usersRes = await request(app)
      .get('/api/rbac/users')
      .set('Authorization', `Bearer ${adminToken}`);

    const noPermsUser = usersRes.body.data.users.find(
      (u: any) => u.email === TEST_USERS.noPermsUser.email
    );
    const userId = noPermsUser._id || noPermsUser.id;

    const grantRes = await request(app)
      .post(`/api/rbac/users/${userId}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permission: 'dashboard:mje' });

    expect(grantRes.status).toBe(200);
    expect(grantRes.body.success).toBe(true);
    expect(grantRes.body.data.permissions).toContain('dashboard:mje');

    // Cleanup: revoke the permission
    await request(app)
      .delete(`/api/rbac/users/${userId}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permission: 'dashboard:mje' });
  });

  it('revokes a permission from a user', async () => {
    const usersRes = await request(app)
      .get('/api/rbac/users')
      .set('Authorization', `Bearer ${adminToken}`);

    const mjeUser = usersRes.body.data.users.find(
      (u: any) => u.email === TEST_USERS.mjeUser.email
    );
    const userId = mjeUser._id || mjeUser.id;

    const revokeRes = await request(app)
      .delete(`/api/rbac/users/${userId}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permission: 'dashboard:mje' });

    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body.data.permissions).not.toContain('dashboard:mje');

    // Cleanup: re-grant the permission
    await request(app)
      .post(`/api/rbac/users/${userId}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permission: 'dashboard:mje' });
  });

  it('rejects invalid permission string', async () => {
    const usersRes = await request(app)
      .get('/api/rbac/users')
      .set('Authorization', `Bearer ${adminToken}`);

    const user = usersRes.body.data.users[0];
    const userId = user._id || user.id;

    const res = await request(app)
      .post(`/api/rbac/users/${userId}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permission: 'invalid:nonexistent' });

    expect(res.status).toBe(400);
  });

  it('bulk sets permissions with PUT', async () => {
    const usersRes = await request(app)
      .get('/api/rbac/users')
      .set('Authorization', `Bearer ${adminToken}`);

    const noPermsUser = usersRes.body.data.users.find(
      (u: any) => u.email === TEST_USERS.noPermsUser.email
    );
    const userId = noPermsUser._id || noPermsUser.id;

    const newPermissions = ['rag:confluence', 'dashboard:mje', 'dashboard:atr'];

    const res = await request(app)
      .put(`/api/rbac/users/${userId}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permissions: newPermissions });

    expect(res.status).toBe(200);
    expect(res.body.data.permissions).toEqual(expect.arrayContaining(newPermissions));

    // Cleanup: reset to original
    await request(app)
      .put(`/api/rbac/users/${userId}/permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ permissions: ['rag:confluence'] });
  });
});
