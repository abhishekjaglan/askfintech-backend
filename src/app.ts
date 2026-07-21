import express from 'express';
import cors from 'cors';
import router from './route.js';
import swaggerUi from 'swagger-ui-express';
import { swaggerSpec } from './shared/utils/swagger.js';

const allowedOrigins = [
  'http://localhost',
  'http://localhost:80',
  'http://localhost:4173',
  'http://localhost:5173',
  'http://100.126.76.12',
  'http://100.126.76.12:4173',
  'http://153.84.161.137:4173',
  'http://153.84.161.137',
  'https://askfinancetech.ncratleos.com',
];

export function createApp() {
  const app = express();

  app.use(cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (allowedOrigins.indexOf(origin) !== -1 || process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true
  }));

  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));
  app.use('/api', router);

  return app;
}
