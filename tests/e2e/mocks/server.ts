import { setupServer } from 'msw/node';
import { allHandlers } from './handlers.js';

export const mockServer = setupServer(...allHandlers);

export function startMockServer() {
  mockServer.listen({
    onUnhandledRequest: 'bypass',
  });
}

export function stopMockServer() {
  mockServer.close();
}

export function resetMockHandlers() {
  mockServer.resetHandlers();
}
