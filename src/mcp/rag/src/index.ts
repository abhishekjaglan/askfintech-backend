import { RAGServer } from "./server/server.js";

const server = new RAGServer();
server.run().catch(console.error);