import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import { config } from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { TEST_USERS } from './users.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(__dirname, '../.env.test'), override: true });

const SALT_ROUNDS = 12;

const userSchema = new mongoose.Schema({
  username: String,
  email: String,
  password: String,
  firstName: String,
  lastName: String,
  role: { type: String, default: 'user' },
  permissions: { type: [String], default: ['rag:confluence'] },
  isActive: { type: Boolean, default: true },
  avatar: String,
  lastLogin: Date,
}, { timestamps: true });

export async function seedMongo(): Promise<void> {
  const connectionString = process.env.COSMOS_DB_LOCAL_CONNECTION_STRING
    || 'mongodb://admin:testpass@localhost:27018/?authSource=admin';
  const dbName = process.env.COSMOS_DB_LOCAL_NAME || 'rag-db-test';

  await mongoose.connect(connectionString, { dbName });

  const User = mongoose.models['User'] || mongoose.model('User', userSchema, 'users');

  // Clear existing test users
  await User.deleteMany({ email: { $regex: /^e2e-/ } });

  // Insert test users with hashed passwords
  for (const [, userData] of Object.entries(TEST_USERS)) {
    const hashedPassword = await bcrypt.hash(userData.password, SALT_ROUNDS);

    await User.create({
      username: userData.username,
      email: userData.email,
      password: hashedPassword,
      firstName: userData.firstName,
      lastName: userData.lastName,
      role: userData.role,
      permissions: userData.permissions,
      isActive: true,
    });
  }

  console.log(`  ✅ Seeded ${Object.keys(TEST_USERS).length} test users into MongoDB`);
  await mongoose.disconnect();
}

if (process.argv[1] && process.argv[1].includes('seed-mongo')) {
  seedMongo()
    .then(() => process.exit(0))
    .catch((err) => { console.error(err); process.exit(1); });
}
