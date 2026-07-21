import { jest } from '@jest/globals';

jest.mock('../../repositories/conversationRepository', () => ({
  conversationRepository: {
    create: jest.fn(),
    findById: jest.fn(),
    findByIdAndUserId: jest.fn(),
    findByUserId: jest.fn(),
    update: jest.fn(),
    softDelete: jest.fn(),
  }
}));

jest.mock('../../repositories/messageRepository', () => ({
  messageRepository: {
    getLastMessage: jest.fn(),
    getRecentContext: jest.fn(),
    findByConversationId: jest.fn(),
  }
}));

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }
}));

import { conversationService } from '../../services/conversationService';
import { conversationRepository } from '../../repositories/conversationRepository';
import { messageRepository } from '../../repositories/messageRepository';

const mockConv = {
  _id: { toString: () => 'conv-id-1' },
  userId: 'user-id-1',
  title: 'New Chat',
  isActive: true,
  messageCount: 0,
};

const mockConv2 = {
  _id: { toString: () => 'conv-id-2' },
  userId: 'user-id-1',
  title: 'Existing Chat',
  isActive: true,
  messageCount: 3,
};

beforeEach(() => jest.clearAllMocks());

// =============================================================================
// createConversation
// =============================================================================

describe('conversationService.createConversation', () => {
  it('creates and returns a conversation with default title', async () => {
    jest.mocked(conversationRepository.create).mockResolvedValue(mockConv as any);

    const result = await conversationService.createConversation('user-id-1');

    expect(conversationRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-id-1' })
    );
    expect(result).toEqual(mockConv);
  });

  it('creates conversation with custom title when provided', async () => {
    const customConv = { ...mockConv, title: 'My Custom Chat' };
    jest.mocked(conversationRepository.create).mockResolvedValue(customConv as any);

    const result = await conversationService.createConversation('user-id-1', 'My Custom Chat');

    expect(conversationRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-id-1', title: 'My Custom Chat' })
    );
    expect(result.title).toBe('My Custom Chat');
  });

  it('throws when repository fails', async () => {
    jest.mocked(conversationRepository.create).mockRejectedValue(new Error('DB error') as never);

    await expect(
      conversationService.createConversation('user-id-1')
    ).rejects.toThrow('Failed to create conversation');
  });
});

// =============================================================================
// getConversations
// =============================================================================

describe('conversationService.getConversations', () => {
  it('returns enriched conversations with lastMessage', async () => {
    const mockLastMsg = {
      content: 'Hello',
      timestamp: new Date('2024-01-01'),
      role: 'user',
    };
    jest.mocked(conversationRepository.findByUserId).mockResolvedValue([mockConv, mockConv2] as any);
    jest.mocked(messageRepository.getLastMessage).mockResolvedValue(mockLastMsg as any);

    const result = await conversationService.getConversations('user-id-1');

    expect(conversationRepository.findByUserId).toHaveBeenCalledWith('user-id-1');
    expect(messageRepository.getLastMessage).toHaveBeenCalledTimes(2);
    expect(result).toHaveLength(2);
    expect(result[0].lastMessage).toEqual({
      content: 'Hello',
      timestamp: mockLastMsg.timestamp,
      role: 'user',
    });
  });

  it('returns conversations with undefined lastMessage when no messages', async () => {
    jest.mocked(conversationRepository.findByUserId).mockResolvedValue([mockConv] as any);
    jest.mocked(messageRepository.getLastMessage).mockResolvedValue(null as any);

    const result = await conversationService.getConversations('user-id-1');

    expect(result[0].lastMessage).toBeUndefined();
  });

  it('returns empty array when user has no conversations', async () => {
    jest.mocked(conversationRepository.findByUserId).mockResolvedValue([] as any);

    const result = await conversationService.getConversations('user-id-1');

    expect(result).toHaveLength(0);
  });

  it('throws when repository fails', async () => {
    jest.mocked(conversationRepository.findByUserId).mockRejectedValue(
      new Error('DB error') as never
    );

    await expect(
      conversationService.getConversations('user-id-1')
    ).rejects.toThrow('Failed to get conversations');
  });
});

// =============================================================================
// getConversationById
// =============================================================================

describe('conversationService.getConversationById', () => {
  it('returns conversation when found and authorized', async () => {
    jest.mocked(conversationRepository.findByIdAndUserId).mockResolvedValue(mockConv as any);

    const result = await conversationService.getConversationById('conv-id-1', 'user-id-1');

    expect(conversationRepository.findByIdAndUserId).toHaveBeenCalledWith('conv-id-1', 'user-id-1');
    expect(result).toEqual(mockConv);
  });

  it('returns null when conversation not found or unauthorized', async () => {
    jest.mocked(conversationRepository.findByIdAndUserId).mockResolvedValue(null as any);

    const result = await conversationService.getConversationById('conv-id-x', 'user-id-1');

    expect(result).toBeNull();
  });

  it('throws when repository fails', async () => {
    jest.mocked(conversationRepository.findByIdAndUserId).mockRejectedValue(
      new Error('DB error') as never
    );

    await expect(
      conversationService.getConversationById('conv-id-1', 'user-id-1')
    ).rejects.toThrow('Failed to get conversation');
  });
});

// =============================================================================
// getConversationWithMessages
// =============================================================================

describe('conversationService.getConversationWithMessages', () => {
  const mockPagination = {
    messages: [],
    total: 0,
    limit: 50,
    offset: 0,
    hasMore: false,
  };

  it('returns conversation and messages when authorized', async () => {
    jest.mocked(conversationRepository.findByIdAndUserId).mockResolvedValue(mockConv as any);
    jest.mocked(messageRepository.findByConversationId).mockResolvedValue(mockPagination as any);

    const result = await conversationService.getConversationWithMessages(
      'conv-id-1',
      'user-id-1'
    );

    expect(result).not.toBeNull();
    expect(result!.conversation).toEqual(mockConv);
    expect(result!.messages).toEqual(mockPagination);
  });

  it('returns null when conversation not found', async () => {
    jest.mocked(conversationRepository.findByIdAndUserId).mockResolvedValue(null as any);

    const result = await conversationService.getConversationWithMessages(
      'conv-id-x',
      'user-id-1'
    );

    expect(result).toBeNull();
  });

  it('uses provided limit and offset', async () => {
    jest.mocked(conversationRepository.findByIdAndUserId).mockResolvedValue(mockConv as any);
    jest.mocked(messageRepository.findByConversationId).mockResolvedValue(mockPagination as any);

    await conversationService.getConversationWithMessages('conv-id-1', 'user-id-1', 10, 20);

    expect(messageRepository.findByConversationId).toHaveBeenCalledWith('conv-id-1', 10, 20);
  });

  it('throws when repository fails', async () => {
    jest.mocked(conversationRepository.findByIdAndUserId).mockRejectedValue(
      new Error('DB error') as never
    );

    await expect(
      conversationService.getConversationWithMessages('conv-id-1', 'user-id-1')
    ).rejects.toThrow('Failed to get conversation with messages');
  });
});

// =============================================================================
// updateTitle
// =============================================================================

describe('conversationService.updateTitle', () => {
  it('updates and returns the conversation with new title', async () => {
    const updatedConv = { ...mockConv, title: 'New Title' };
    jest.mocked(conversationRepository.findByIdAndUserId).mockResolvedValue(mockConv as any);
    jest.mocked(conversationRepository.update).mockResolvedValue(updatedConv as any);

    const result = await conversationService.updateTitle('conv-id-1', 'user-id-1', 'New Title');

    expect(conversationRepository.update).toHaveBeenCalledWith('conv-id-1', { title: 'New Title' });
    expect(result!.title).toBe('New Title');
  });

  it('returns null when conversation not found or unauthorized', async () => {
    jest.mocked(conversationRepository.findByIdAndUserId).mockResolvedValue(null as any);

    const result = await conversationService.updateTitle('conv-id-x', 'user-id-1', 'Title');

    expect(result).toBeNull();
    expect(conversationRepository.update).not.toHaveBeenCalled();
  });

  it('throws when repository fails', async () => {
    jest.mocked(conversationRepository.findByIdAndUserId).mockRejectedValue(
      new Error('DB error') as never
    );

    await expect(
      conversationService.updateTitle('conv-id-1', 'user-id-1', 'Title')
    ).rejects.toThrow('Failed to update conversation title');
  });
});

// =============================================================================
// deleteConversation
// =============================================================================

describe('conversationService.deleteConversation', () => {
  it('returns true when conversation is soft-deleted successfully', async () => {
    jest.mocked(conversationRepository.findByIdAndUserId).mockResolvedValue(mockConv as any);
    jest.mocked(conversationRepository.softDelete).mockResolvedValue(undefined as any);

    const result = await conversationService.deleteConversation('conv-id-1', 'user-id-1');

    expect(conversationRepository.softDelete).toHaveBeenCalledWith('conv-id-1');
    expect(result).toBe(true);
  });

  it('returns false when conversation not found or unauthorized', async () => {
    jest.mocked(conversationRepository.findByIdAndUserId).mockResolvedValue(null as any);

    const result = await conversationService.deleteConversation('conv-id-x', 'user-id-1');

    expect(result).toBe(false);
    expect(conversationRepository.softDelete).not.toHaveBeenCalled();
  });

  it('throws when repository fails', async () => {
    jest.mocked(conversationRepository.findByIdAndUserId).mockRejectedValue(
      new Error('DB error') as never
    );

    await expect(
      conversationService.deleteConversation('conv-id-1', 'user-id-1')
    ).rejects.toThrow('Failed to delete conversation');
  });
});

// =============================================================================
// generateTitleFromMessage
// =============================================================================

describe('conversationService.generateTitleFromMessage', () => {
  it('returns the message as-is when 50 chars or fewer', () => {
    const msg = 'Short message';
    expect(conversationService.generateTitleFromMessage(msg)).toBe('Short message');
  });

  it('truncates message longer than 50 chars and adds ellipsis', () => {
    const msg = 'a'.repeat(51);
    const result = conversationService.generateTitleFromMessage(msg);
    expect(result.endsWith('...')).toBe(true);
    expect(result.length).toBeLessThanOrEqual(53); // 50 + '...'
  });

  it('trims leading and trailing whitespace', () => {
    const msg = '  Hello World  ';
    expect(conversationService.generateTitleFromMessage(msg)).toBe('Hello World');
  });

  it('returns exactly 50-char message unchanged', () => {
    const msg = 'a'.repeat(50);
    expect(conversationService.generateTitleFromMessage(msg)).toBe(msg);
  });
});

// =============================================================================
// updateTitleFromFirstMessage
// =============================================================================

describe('conversationService.updateTitleFromFirstMessage', () => {
  it('updates title when conversation still has default "New Chat" title', async () => {
    const newChatConv = { ...mockConv, title: 'New Chat' };
    jest.mocked(conversationRepository.findById).mockResolvedValue(newChatConv as any);
    jest.mocked(conversationRepository.update).mockResolvedValue(newChatConv as any);

    await conversationService.updateTitleFromFirstMessage('conv-id-1', 'What are the Q3 results?');

    expect(conversationRepository.update).toHaveBeenCalledWith(
      'conv-id-1',
      expect.objectContaining({ title: expect.any(String) })
    );
  });

  it('does not update title when conversation already has a custom title', async () => {
    const customConv = { ...mockConv, title: 'Custom Title' };
    jest.mocked(conversationRepository.findById).mockResolvedValue(customConv as any);

    await conversationService.updateTitleFromFirstMessage('conv-id-1', 'New message');

    expect(conversationRepository.update).not.toHaveBeenCalled();
  });

  it('does not throw when conversation is not found', async () => {
    jest.mocked(conversationRepository.findById).mockResolvedValue(null as any);

    await expect(
      conversationService.updateTitleFromFirstMessage('conv-id-x', 'message')
    ).resolves.toBeUndefined();
  });

  it('does not propagate errors (non-critical operation)', async () => {
    jest.mocked(conversationRepository.findById).mockRejectedValue(
      new Error('DB error') as never
    );

    await expect(
      conversationService.updateTitleFromFirstMessage('conv-id-1', 'message')
    ).resolves.toBeUndefined();
  });
});
