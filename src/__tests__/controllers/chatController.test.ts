import { jest } from '@jest/globals';

jest.mock('../../services/chatService', () => ({
  chatService: {
    processChat: jest.fn(),
    getAvailableAgents: jest.fn()
  }
}));

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }
}));

import { chatController } from '../../controllers/chatController';
import { chatService } from '../../services/chatService';
import type { Request, Response } from 'express';

const mockReq = (body: Record<string, unknown> = {}, user?: Record<string, unknown>): Request =>
  ({ body, user } as unknown as Request);

const mockRes = (): Response => {
  const res = {} as Response;
  (res as any).status = jest.fn().mockReturnValue(res);
  (res as any).json = jest.fn().mockReturnValue(res);
  return res;
};

beforeEach(() => jest.clearAllMocks());

describe('chatController.chat', () => {
  it('returns 400 when prompt is missing', async () => {
    const req = mockReq({ agentType: 'confluence' }, { userId: 'user123' });
    const res = mockRes();

    await chatController.chat(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Prompt is required and must be a non-empty string' })
    );
  });

  it('returns 400 when prompt is empty string', async () => {
    const req = mockReq({ prompt: '   ', agentType: 'confluence' }, { userId: 'user123' });
    const res = mockRes();

    await chatController.chat(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
  });

  it('accepts prompt with leading/trailing whitespace when non-empty', async () => {
    const mockResult = { answer: 'ok', sources: [] };
    jest.mocked(chatService.processChat).mockResolvedValue(mockResult as any);

    const req = mockReq(
      { prompt: '  hello  ', agentType: 'confluence' },
      { userId: 'user123' }
    );
    const res = mockRes();

    await chatController.chat(req, res);

    // '  hello  '.trim().length > 0, so it should pass validation and reach the service
    expect(chatService.processChat).toHaveBeenCalled();
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true })
    );
  });

  it('returns 400 when prompt is not a string', async () => {
    const req = mockReq({ prompt: 123, agentType: 'confluence' }, { userId: 'user123' });
    const res = mockRes();

    await chatController.chat(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
  });

  it('returns 400 when agentType is missing', async () => {
    const req = mockReq({ prompt: 'hello' }, { userId: 'user123' });
    const res = mockRes();

    await chatController.chat(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('Invalid agent type') })
    );
  });

  it('returns 400 when agentType is invalid', async () => {
    const req = mockReq({ prompt: 'hello', agentType: 'unknown_agent' }, { userId: 'user123' });
    const res = mockRes();

    await chatController.chat(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('Invalid agent type') })
    );
  });

  it('returns 400 when temperature is below 0', async () => {
    const req = mockReq(
      { prompt: 'hello', agentType: 'confluence', temperature: -0.1 },
      { userId: 'user123' }
    );
    const res = mockRes();

    await chatController.chat(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Temperature must be between 0 and 2' })
    );
  });

  it('returns 400 when temperature is above 2', async () => {
    const req = mockReq(
      { prompt: 'hello', agentType: 'confluence', temperature: 2.1 },
      { userId: 'user123' }
    );
    const res = mockRes();

    await chatController.chat(req, res);

    expect((res as any).status).toHaveBeenCalledWith(400);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Temperature must be between 0 and 2' })
    );
  });

  it('returns 401 when userId is missing from req.user', async () => {
    const req = mockReq({ prompt: 'hello', agentType: 'confluence' });
    const res = mockRes();

    await chatController.chat(req, res);

    expect((res as any).status).toHaveBeenCalledWith(401);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'User not authenticated' })
    );
  });

  it('calls chatService.processChat and returns 200 on success', async () => {
    const mockResult = { answer: 'test answer', sources: [] };
    jest.mocked(chatService.processChat).mockResolvedValue(mockResult as any);

    const req = mockReq(
      { prompt: 'What is confluence?', agentType: 'confluence' },
      { userId: 'user123' }
    );
    const res = mockRes();

    await chatController.chat(req, res);

    expect(chatService.processChat).toHaveBeenCalledWith(
      'confluence',
      'What is confluence?',
      'user123',
      expect.any(Object)
    );
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, data: mockResult })
    );
  });

  it('returns 500 when chatService.processChat throws', async () => {
    jest.mocked(chatService.processChat).mockRejectedValue(new Error('Service error') as never);

    const req = mockReq(
      { prompt: 'hello', agentType: 'confluence' },
      { userId: 'user123' }
    );
    const res = mockRes();

    await chatController.chat(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

describe('chatController.getAgents', () => {
  it('returns agents from chatService', async () => {
    const mockAgents = [{ type: 'confluence', name: 'Confluence Docs' }];
    jest.mocked(chatService.getAvailableAgents).mockReturnValue(mockAgents as any);

    const req = mockReq();
    const res = mockRes();

    await chatController.getAgents(req, res);

    expect(chatService.getAvailableAgents).toHaveBeenCalled();
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, data: { agents: mockAgents } })
    );
  });

  it('returns 500 when chatService.getAvailableAgents throws', async () => {
    jest.mocked(chatService.getAvailableAgents).mockImplementation(() => {
      throw new Error('Service failed');
    });

    const req = mockReq();
    const res = mockRes();

    await chatController.getAgents(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

describe('chatController.getHistory', () => {
  it('returns 501 with unsupported message', async () => {
    const req = mockReq();
    const res = mockRes();

    await chatController.getHistory(req, res);

    expect((res as any).status).toHaveBeenCalledWith(501);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Thread history is not supported with AI Search strategy' })
    );
  });

  it('returns success: false', async () => {
    const req = mockReq();
    const res = mockRes();

    await chatController.getHistory(req, res);

    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false })
    );
  });
});

// =============================================================================
// Additional coverage: disabled agent, maxTokens, conversationId options
// =============================================================================

describe('chatController.chat — additional branches', () => {
  it('includes maxTokens in queryOptions when provided and positive', async () => {
    const mockResult = { answer: 'ok', sources: [], conversationId: 'conv-123' };
    jest.mocked(chatService.processChat).mockResolvedValue(mockResult as any);

    const req = mockReq(
      { prompt: 'hello', agentType: 'confluence', maxTokens: 512 },
      { userId: 'user123' }
    );
    const res = mockRes();

    await chatController.chat(req, res);

    expect(chatService.processChat).toHaveBeenCalledWith(
      'confluence',
      'hello',
      'user123',
      expect.objectContaining({ maxTokens: 512 })
    );
  });

  it('includes conversationId in queryOptions when provided', async () => {
    const mockResult = { answer: 'ok', sources: [], conversationId: 'conv-123' };
    jest.mocked(chatService.processChat).mockResolvedValue(mockResult as any);

    const req = mockReq(
      { prompt: 'hello', agentType: 'confluence', conversationId: 'conv-abc' },
      { userId: 'user123' }
    );
    const res = mockRes();

    await chatController.chat(req, res);

    expect(chatService.processChat).toHaveBeenCalledWith(
      'confluence',
      'hello',
      'user123',
      expect.objectContaining({ conversationId: 'conv-abc' })
    );
  });

  it('does not include maxTokens in queryOptions when zero or negative', async () => {
    const mockResult = { answer: 'ok', sources: [], conversationId: 'conv-123' };
    jest.mocked(chatService.processChat).mockResolvedValue(mockResult as any);

    const req = mockReq(
      { prompt: 'hello', agentType: 'confluence', maxTokens: 0 },
      { userId: 'user123' }
    );
    const res = mockRes();

    await chatController.chat(req, res);

    const callArgs = jest.mocked(chatService.processChat).mock.calls[0];
    const opts = callArgs[3] as any;
    expect(opts.maxTokens).toBeUndefined();
  });
});
