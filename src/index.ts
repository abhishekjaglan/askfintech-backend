import express from 'express';
import { config } from './utils/config.js';
import { logger } from './utils/logger.js';
import cors from 'cors';
import { db } from './database/db.js';
import router from './route.js';
import swaggerUi from 'swagger-ui-express';
import { swaggerSpec } from './utils/swagger.js';
import { mcpClient } from './client/mcpClient.js';
import { startJobs, stopJobs } from './jobs/scheduler.js';

// Disable TLS certificate validation for corporate proxies
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const app = express();

const allowedOrigins = [
  'http://localhost:4173',  // Local frontend preview
  'http://localhost:5173',  // Local frontend dev
  'http://100.126.76.12',  // VM IP without port
  'http://100.126.76.12:4173',  // VM frontend on port 4173
  'http://153.84.161.137:4173',
  'http://153.84.161.137'
];

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (like mobile apps or curl requests)
    if (!origin) return callback(null, true);
    
    if (allowedOrigins.indexOf(origin) !== -1 || process.env.NODE_ENV === 'development') {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Swagger documentation route
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

app.use('/api', router);

const startServer = async () => {
    try {
        await db.connect();
        
        // Start scheduled jobs
        startJobs();

        app.listen(config.port, () => {
            logger.info(`Server running on port ${config.port} in ${config.env} mode`);
        });
        // MCP client will be initialized lazily when first MCP request is made
        logger.info('Server started successfully. MCP client will connect on first use.');
    } catch (error:any) {
        logger.error('Error starting server:', error);
        process.exit(1);
    }
}

process.on('SIGINT', async () => {
    stopJobs();
    await mcpClient.cleanup();
    process.exit(0);
});
process.on('SIGTERM', async () => {
    stopJobs();
    await mcpClient.cleanup();
    process.exit(0);
});

startServer();