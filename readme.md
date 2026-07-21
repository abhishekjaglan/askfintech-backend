"# RAG Backend - Azure Cosmos DB Edition

Backend service for a Retrieval-Augmented Generation (RAG) system with Azure Cosmos DB, Azure OpenAI, and Azure AI Search integration.

## 🚀 Quick Start

```bash
# Install dependencies
npm install

# Set up environment
copy .env.local.example .env
# Edit .env with your Cosmos DB connection string

# Initialize database
npm run init:db

# Start development server
npm run dev
```

**New to this project?** → See [QUICKSTART.md](./QUICKSTART.md) for 5-minute setup guide

## 📋 Documentation

- **[Quick Start Guide](./QUICKSTART.md)** - Get running in 5 minutes
- **[Complete Setup Guide](./COSMOS_DB_SETUP.md)** - Comprehensive Cosmos DB setup
- **[Migration Summary](./MIGRATION_SUMMARY.md)** - What changed and why

## 🏗️ Architecture

### Environment Setup

**2 Cosmos DB Instances:**

1. **Dev/Test Instance** (`cosmos-rag-devtest`)
   - Shared by local development AND test Web App
   - Database: `rag-db-devtest`
   - Mode: Serverless

2. **Production Instance** (`cosmos-rag-prod`)
   - Dedicated for production Web App
   - Database: `rag-db-prod`
   - Mode: Provisioned with autoscale

**Connection Flow:**
- **Local Dev:** Your machine → Internet → Cosmos DB (dev/test)
- **Test Env:** Azure Web App → Azure Network → Same Cosmos DB (dev/test)
- **Production:** Azure Web App → Private Endpoint → Cosmos DB (prod)

See [ARCHITECTURE.md](./ARCHITECTURE.md) for detailed diagrams and explanations.

### Database: Azure Cosmos DB (MongoDB API)
- **Collection:** `users` with partition key `/email`
- **Indexes:** Optimized for high performance and low RU consumption
- **Why Mongoose?** Uses Cosmos DB's MongoDB API - zero code changes needed!
  - Alternative `@azure/cosmos` would require complete rewrite

### Tech Stack
- **Runtime:** Node.js 20+ with TypeScript
- **Database:** Azure Cosmos DB (MongoDB API via Mongoose)
- **ORM:** Mongoose (not @azure/cosmos)
- **AI/ML:** Azure OpenAI, Azure AI Search
- **Authentication:** JWT
- **Deployment:** Docker, Azure Web App

## 🔧 Environment Setup

### Two Cosmos DB Instances:

1. **Dev/Test Environment (cosmos-rag-devtest)**
   - Used by: Local development + Test Web App
   - Template: `.env.local.example` (for local) or `.env.test.example` (for Web App)
   - Database: `rag-db-devtest`

2. **Production (cosmos-rag-prod)**
   - Used by: Production Web App only
   - Template: `.env.production.example`
   - Database: `rag-db-prod`
   - Security: Azure Key Vault for secrets

## 📦 Available Scripts

```bash
npm run dev          # Start development server
npm run build        # Build TypeScript to JavaScript
npm start            # Start production server
npm run init:db      # Initialize database and indexes
npm test             # Run tests
npm run test:coverage # Run tests with coverage
```

## 🐳 Docker Deployment

### Build and Run Locally

```bash
docker build -t rag-backend:latest .
docker run -p 8080:8080 --env-file .env rag-backend:latest
```

### Deploy to Azure Web App

See [COSMOS_DB_SETUP.md](./COSMOS_DB_SETUP.md#deployment-to-azure-web-app) for complete deployment guide.

## 🗄️ Database Schema

### Users Collection

```typescript
{
  _id: ObjectId,
  username: String (unique),
  email: String (unique, partition key),
  password: String (hashed),
  firstName: String,
  lastName: String,
  avatar: String,
  role: 'user' | 'admin' | 'moderator',
  isActive: Boolean,
  lastLogin: Date,
  createdAt: Date,
  updatedAt: Date
}
```

## 🔒 Security

- SSL/TLS encryption for all connections
- Password hashing with bcrypt
- JWT authentication
- Azure Key Vault integration (production)
- Non-root Docker user
- Input validation with Mongoose

## 📊 Features

- ✅ User authentication and authorization
- ✅ RAG with Azure OpenAI integration
- ✅ Vector search with Azure AI Search
- ✅ Multi-environment configuration
- ✅ Production-ready Docker setup
- ✅ Health check endpoint
- ✅ Comprehensive logging with Winston
- ✅ API documentation with Swagger

## 🧪 Testing

```bash
# Run all tests
npm test

# Watch mode
npm run test:watch

# Coverage report
npm run test:coverage
```

## 📝 API Documentation

Once the server is running, access Swagger UI at:
```
http://localhost:3000/api-docs
```

## 🛠️ Troubleshooting

### Connection Issues
- Verify connection string format
- Check Cosmos DB firewall rules
- Ensure SSL is enabled

### Performance Issues
- Monitor RU consumption in Azure Portal
- Review index usage
- Check query patterns

See [COSMOS_DB_SETUP.md](./COSMOS_DB_SETUP.md#troubleshooting) for detailed troubleshooting.

## 📚 Resources

- [Azure Cosmos DB Documentation](https://learn.microsoft.com/azure/cosmos-db/)
- [Cosmos DB MongoDB API](https://learn.microsoft.com/azure/cosmos-db/mongodb/introduction)
- [Mongoose Documentation](https://mongoosejs.com/)
- [Azure OpenAI Service](https://learn.microsoft.com/azure/ai-services/openai/)

## 📄 License

ISC

## 🤝 Contributing

1. Create a feature branch
2. Make your changes
3. Run tests
4. Submit a pull request

---

**Version:** 1.0.0  
**Last Updated:** November 11, 2025
