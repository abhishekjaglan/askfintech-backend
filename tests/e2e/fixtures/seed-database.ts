import { seedMongo } from './seed-mongo.js';
import { seedPostgres } from './seed-postgres.js';

async function seedAll() {
  console.log('\n🌱 Seeding test databases...\n');

  try {
    await seedMongo();
    await seedPostgres();
    console.log('\n✅ All databases seeded successfully!\n');
  } catch (error) {
    console.error('\n❌ Seeding failed:', error);
    process.exit(1);
  }
}

seedAll();
