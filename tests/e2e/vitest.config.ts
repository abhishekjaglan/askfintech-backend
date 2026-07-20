import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['./setup/setup-env.ts'],
    globalSetup: ['./setup/global-setup.ts'],
    testTimeout: 30000,
    hookTimeout: 60000,
    pool: 'forks',
    poolOptions: {
      forks: { maxForks: 4 },
    },
    include: ['tests/**/*.spec.ts'],
  },
  resolve: {
    alias: {
      '@backend': path.resolve(__dirname, '../../src'),
    },
  },
});
