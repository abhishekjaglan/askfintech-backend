import { githubServer } from "./server/server.js";

githubServer.run().catch(() => {console.error("[Github MCP Server] Failed to start server")});