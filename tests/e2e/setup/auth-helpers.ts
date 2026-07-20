import request from 'supertest';
import { app } from '../helpers/app.js';

export async function loginAs(email: string, password: string): Promise<string> {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ email, password });

  if (res.status !== 200) {
    throw new Error(`Login failed for ${email}: ${res.status} - ${JSON.stringify(res.body)}`);
  }

  return res.body.data.token;
}

export async function getAdminToken(): Promise<string> {
  return loginAs('e2e-admin@test.com', 'TestPass123!');
}

export async function getMjeUserToken(): Promise<string> {
  return loginAs('e2e-mje@test.com', 'TestPass123!');
}

export async function getAtrUserToken(): Promise<string> {
  return loginAs('e2e-atr@test.com', 'TestPass123!');
}

export async function getNoPermsUserToken(): Promise<string> {
  return loginAs('e2e-noperms@test.com', 'TestPass123!');
}

export async function getJiraUserToken(): Promise<string> {
  return loginAs('e2e-jira@test.com', 'TestPass123!');
}

export function authenticatedGet(path: string, token: string) {
  return request(app)
    .get(path)
    .set('Authorization', `Bearer ${token}`);
}

export function authenticatedPost(path: string, token: string, data?: any) {
  const req = request(app)
    .post(path)
    .set('Authorization', `Bearer ${token}`);

  if (data) {
    req.send(data);
  }
  return req;
}

export function authenticatedPatch(path: string, token: string, data?: any) {
  const req = request(app)
    .patch(path)
    .set('Authorization', `Bearer ${token}`);

  if (data) {
    req.send(data);
  }
  return req;
}

export function authenticatedDelete(path: string, token: string, data?: any) {
  const req = request(app)
    .delete(path)
    .set('Authorization', `Bearer ${token}`);

  if (data) {
    req.send(data);
  }
  return req;
}

export function authenticatedPut(path: string, token: string, data?: any) {
  const req = request(app)
    .put(path)
    .set('Authorization', `Bearer ${token}`);

  if (data) {
    req.send(data);
  }
  return req;
}
