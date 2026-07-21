import { ConfluenceServer } from "./server/server.js";

const server = new ConfluenceServer();
server.run().catch(console.error);