import { Text2SqlServer } from "./server/server.js";

const server = new Text2SqlServer();
server.run().catch((error) => {
    console.error("[Text2SQL MCP] Fatal error:", error);
    process.exit(1);
});