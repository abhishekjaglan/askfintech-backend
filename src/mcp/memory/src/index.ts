import { MemoryServer } from "./server/server.js";

const server = new MemoryServer();
server.run().catch((error) => {
    console.error("[Memory MCP] Fatal error:", error);
    process.exit(1);
});