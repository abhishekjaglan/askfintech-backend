import swaggerJsdoc from 'swagger-jsdoc';
import { config } from './config.js';

const options: swaggerJsdoc.Options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'RAG Service API',
      version: '1.0.0',
      description: 'API documentation for Confluence RAG System with Azure OpenAI',
      contact: {
        name: 'API Support',
        email: 'support@example.com'
      }
    },
    servers: [
      {
        url: `http://localhost:${config.port}/api`,
        description: 'Development server'
      }
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT'
        }
      }
    },
    security: [
      {
        bearerAuth: []
      }
    ]
  },
  // Updated paths to match the new modular structure
  apis: ['./src/modules/**/*Routes.ts', './src/modules/**/*Controller.ts']
};

export const swaggerSpec = swaggerJsdoc(options);