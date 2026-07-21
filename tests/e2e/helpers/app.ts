import { createApp } from '../../../src/app.js';
import { db } from '../../../src/shared/database/db.js';
import { cacheService } from '../../../src/shared/cache/cacheService.js';

let initialized = false;

export async function initializeApp() {
  if (!initialized) {
    await db.connect();
    await cacheService.init();
    initialized = true;
  }
}

export async function shutdownApp() {
  if (initialized) {
    await cacheService.close();
    await db.disconnect();
    initialized = false;
  }
}

export const app = createApp();
