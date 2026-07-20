import { execSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const e2eRoot = path.resolve(__dirname, '..');

export async function setup() {
  console.log('\n🚀 E2E Global Setup: Starting test infrastructure...\n');

  // 1. Start Docker test containers
  console.log('🐳 Starting Docker test containers...');
  try {
    execSync('docker compose -f docker-compose.test.yml up -d --wait', {
      cwd: e2eRoot,
      stdio: 'pipe',
      timeout: 120000,
    });
    console.log('✅ Docker containers are up and healthy\n');
  } catch (error: any) {
    console.error('❌ Failed to start Docker containers:', error.message);
    throw error;
  }

  // 2. Wait a moment for services to fully initialize
  await new Promise((resolve) => setTimeout(resolve, 2000));

  // 3. Seed the databases
  console.log('🌱 Seeding test databases...');
  try {
    execSync('npx tsx fixtures/seed-database.ts', {
      cwd: e2eRoot,
      stdio: 'pipe',
      timeout: 60000,
      env: { ...process.env, NODE_ENV: 'test' },
    });
    console.log('✅ Databases seeded\n');
  } catch (error: any) {
    console.error('❌ Failed to seed databases:', error.message);
    console.error(error.stderr?.toString());
    throw error;
  }

  console.log('🎯 E2E infrastructure ready!\n');
}

export async function teardown() {
  console.log('\n🧹 E2E Global Teardown: Cleaning up...\n');

  try {
    execSync('docker compose -f docker-compose.test.yml down -v', {
      cwd: path.resolve(__dirname, '..'),
      stdio: 'pipe',
      timeout: 30000,
    });
    console.log('✅ Docker containers stopped and volumes removed\n');
  } catch (error: any) {
    console.warn('⚠️ Teardown warning:', error.message);
  }
}
