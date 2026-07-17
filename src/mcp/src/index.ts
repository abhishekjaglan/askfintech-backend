import { githubServer } from "./server/server.js";

const server = new githubServer();
server.run().catch(() => { });