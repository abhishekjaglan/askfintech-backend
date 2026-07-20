import mongoose from 'mongoose';
import { config } from '../utils/config.js';
import { logger } from '../utils/logger.js';
import User from '../models/Users.js';

interface DatabaseConfig {
  uri: string;
  options: mongoose.ConnectOptions;
}

export class DB {
    private connectionString: string | undefined = config.mongo_db_connection_string;
    private dbName: string | undefined = config.mongo_db_name;
    private isLocal: boolean = false;

    constructor() {
        this.isLocal = this.connectionString?.includes('localhost') || 
                       this.connectionString?.includes('127.0.0.1') ||
                       this.connectionString?.includes('mongodb://admin') || // Docker MongoDB
                       config.env === 'development' || 
                       config.env === 'dev' || false;
    }

    async connect() {
        try {
            const { uri, options } = this.getDatabaseConfig();
            const dbType = this.isLocal ? 'MongoDB (Docker)' : 'Azure Cosmos DB';
            
            // Enable Mongoose debug mode for Cosmos DB
            if (!this.isLocal) {
                mongoose.set('debug', true);
                logger.info(`🔍 Mongoose debug mode enabled`);
            }
            
            mongoose.connection.on('connected', () => {
                logger.info(`✅ Connected to ${dbType} - Database: ${this.dbName}`);
                logger.info(`🌍 Environment: ${config.env || 'development'}`);
            });

            mongoose.connection.on('error', (error) => {
                logger.error(`❌ ${dbType} connection error:`, error);
            });

            mongoose.connection.on('disconnected', () => {
                logger.info(`⚠️ ${dbType} disconnected`);
            });

            // Log connection attempt details
            logger.info(`🔗 Attempting connection to ${dbType}`);
            logger.info(`📍 Host: ${uri.split('@')[1]?.split('/')[0] || 'unknown'}`);
            logger.info(`⏱️  Timeout settings: serverSelection=${options.serverSelectionTimeoutMS}ms, socket=${options.socketTimeoutMS}ms`);

            // Connect to database
            await mongoose.connect(uri, options);

            // For test/prod (CosmosDB), ensure database and collections exist
            if (!this.isLocal) {
                await this.initializeCosmosDB();
            } else {
                // For local MongoDB, just ensure indexes
                await this.ensureIndexes();
            }

        } catch (error) {
            logger.error('❌ Failed to connect to database:', error);
            process.exit(1);
        }
    }

    private getDatabaseConfig(): DatabaseConfig {
        if (!this.connectionString) {
            throw new Error('Database connection string is not defined in environment variables');
        }

        // Database connection string formats:
        // Local MongoDB: mongodb://localhost:27017
        // Azure Cosmos DB: mongodb://<account>:<key>@<account>.mongo.cosmos.azure.com:10255/?ssl=true&replicaSet=globaldb&retrywrites=false
        
        let uri = this.connectionString;
        
        // Append database name to URI
        if (this.isLocal) {
            if (uri.includes('/?') && this.dbName) {
                uri = uri.replace('/?', `/${this.dbName}?`);
            } else if (!uri.includes('?') && this.dbName) {
                uri = `${uri}/${this.dbName}`;
            }
        } else {
            // For Cosmos DB: handle query string format
            if (!uri.includes('/?') && this.dbName) {
                uri = `${uri}/${this.dbName}`;
            } else if (uri.includes('/?') && this.dbName) {
                uri = uri.replace('/?', `/${this.dbName}?`);
            }
        }

        const options: any = {
            maxPoolSize: 10,
            serverSelectionTimeoutMS: this.isLocal ? 5000 : 30000,
            socketTimeoutMS: this.isLocal ? 10000 : 120000, // 2 minutes for Cosmos DB
            connectTimeoutMS: this.isLocal ? 10000 : 30000,
            bufferCommands: false,
            retryWrites: false, // Disabled for Cosmos DB compatibility
            minPoolSize: this.isLocal ? 1 : 2,
            family: 4, // Force IPv4
            useNewUrlParser: true,
            useUnifiedTopology: true,
            // For Cosmos DB private endpoint - ensure proper TLS/SNI
            ssl: !this.isLocal,
            sslValidate: !this.isLocal,
        };

        if (this.isLocal) {
            logger.info('🏠 Using local MongoDB on VM');
            logger.info(`📦 Database: ${this.dbName}`);
        } else {
            logger.info('☁️ Connecting to Azure Cosmos DB via Private Endpoint');
        }

        return { uri, options };
    }

    /**
     * Initialize CosmosDB: Create database if it doesn't exist, ensure collections and indexes
     * Only runs in test/production environments (CosmosDB)
     */
    private async initializeCosmosDB(): Promise<void> {
        try {
            logger.info('🚀 Initializing Azure Cosmos DB...');
            
            const db = mongoose.connection.db;
            if (!db) {
                throw new Error('Database connection not established');
            }

            // Check if database exists by listing collections
            // If no error, database exists; CosmosDB creates DB automatically on first collection
            const collections = await db.listCollections().toArray();
            const collectionNames = collections.map(c => c.name);
            
            logger.info(`📋 Found ${collections.length} existing collection(s): ${collectionNames.join(', ') || 'None'}`);

            // Ensure 'users' collection exists
            if (!collectionNames.includes('users')) {
                logger.info('📦 Creating "users" collection in Cosmos DB...');
                await db.createCollection('users');
                logger.info('✅ "users" collection created');
            } else {
                logger.info('✓ "users" collection already exists');
            }

            // Ensure indexes are created
            await this.ensureIndexes();

            // Get collection stats
            const userCount = await db.collection('users').countDocuments();
            logger.info(`📊 Users collection: ${userCount} document(s)`);
            
            logger.info('✅ Cosmos DB initialization completed successfully!');

        } catch (error) {
            logger.error('❌ Cosmos DB initialization failed:', error);
            throw error;
        }
    }

    /**
     * Ensure all model indexes are created
     */
    private async ensureIndexes(): Promise<void> {
        try {
            logger.info('🔍 Creating indexes for User model...');
            await User.createIndexes();
            logger.info('✅ Indexes created successfully');

            // Log indexes for verification
            const db = mongoose.connection.db;
            if (db) {
                const indexes = await db.collection('users').indexes();
                logger.info(`🔑 Active indexes: ${indexes.map(i => i.name).join(', ')}`);
            }
        } catch (error) {
            logger.warn('⚠️ Could not create indexes:', error);
        }
    }

    async disconnect() {
        try {
            await mongoose.disconnect();
            logger.info('✅ Disconnected from database');
        } catch (error) {
            logger.error('❌ Error disconnecting from database:', error);
        }
    }

    /**
     * Test database connection
     */
    async testConnection(): Promise<boolean> {
        try {
            const adminDb = mongoose.connection.db?.admin();
            const result = await adminDb?.ping();
            logger.info('✅ Database connection test successful', result);
            return true;
        } catch (error) {
            logger.error('❌ Database connection test failed:', error);
            return false;
        }
    }
}

export const db = new DB();