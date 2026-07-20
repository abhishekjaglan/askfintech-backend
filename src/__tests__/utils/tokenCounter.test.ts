import { jest } from '@jest/globals';

jest.mock('../../shared/utils/logger', () => ({
  logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }
}));

import {
  TOKEN_LIMITS,
  tokenCounterService
} from '../../shared/utils/tokenCounter';

beforeEach(() => jest.clearAllMocks());

describe('TOKEN_LIMITS', () => {
  it('has correct CONTEXT_WINDOW value', () => {
    expect(TOKEN_LIMITS.CONTEXT_WINDOW).toBe(128000);
  });

  it('has MAX_CHUNK_SIZE constant', () => {
    expect(typeof TOKEN_LIMITS.MAX_CHUNK_SIZE).toBe('number');
  });

  it('has RESERVE_FOR_PROCESSING constant', () => {
    expect(typeof TOKEN_LIMITS.RESERVE_FOR_PROCESSING).toBe('number');
  });

  it('has MAX_FINAL_RESPONSE constant', () => {
    expect(TOKEN_LIMITS.MAX_FINAL_RESPONSE).toBeDefined();
  });
});

describe('countTokens', () => {
  it('returns 0 for empty string', () => {
    expect(tokenCounterService.countTokens('')).toBe(0);
  });

  it('returns 0 for null input', () => {
    expect(tokenCounterService.countTokens(null as unknown as string)).toBe(0);
  });

  it('returns 0 for undefined input', () => {
    expect(tokenCounterService.countTokens(undefined as unknown as string)).toBe(0);
  });

  it('uses ceil(text.length / 3.5) formula', () => {
    const text = 'Hello world'; // 11 chars
    expect(tokenCounterService.countTokens(text)).toBe(Math.ceil(11 / 3.5));
  });

  it('returns 1 token for a 3-char string', () => {
    expect(tokenCounterService.countTokens('abc')).toBe(1); // ceil(3/3.5) = 1
  });

  it('handles longer text correctly', () => {
    const text = 'a'.repeat(350);
    expect(tokenCounterService.countTokens(text)).toBe(100); // ceil(350/3.5) = 100
  });
});

describe('countTokensForTexts', () => {
  it('returns 0 for null input', () => {
    expect(tokenCounterService.countTokensForTexts(null as unknown as string[])).toBe(0);
  });

  it('returns 0 for undefined input', () => {
    expect(tokenCounterService.countTokensForTexts(undefined as unknown as string[])).toBe(0);
  });

  it('returns 0 for empty array', () => {
    expect(tokenCounterService.countTokensForTexts([])).toBe(0);
  });

  it('sums tokens across multiple texts', () => {
    const texts = ['Hello', 'World'];
    const expected = tokenCounterService.countTokens('Hello') + tokenCounterService.countTokens('World');
    expect(tokenCounterService.countTokensForTexts(texts)).toBe(expected);
  });

  it('handles single text array', () => {
    const text = 'test string here';
    expect(tokenCounterService.countTokensForTexts([text])).toBe(tokenCounterService.countTokens(text));
  });
});

describe('truncateToTokenLimit', () => {
  it('returns empty string for null input', () => {
    expect(tokenCounterService.truncateToTokenLimit(null as unknown as string, 100)).toBe('');
  });

  it('returns empty string for empty string input', () => {
    expect(tokenCounterService.truncateToTokenLimit('', 100)).toBe('');
  });

  it('returns text unchanged if within limit', () => {
    const text = 'short text';
    const tokens = tokenCounterService.countTokens(text);
    expect(tokenCounterService.truncateToTokenLimit(text, tokens + 10)).toBe(text);
  });

  it('truncates text that exceeds limit', () => {
    const text = 'a'.repeat(1000);
    const maxTokens = 10;
    const result = tokenCounterService.truncateToTokenLimit(text, maxTokens);
    expect(result.length).toBeLessThan(text.length);
  });

  it('adds ellipsis by default when truncating', () => {
    const text = 'a'.repeat(1000);
    const result = tokenCounterService.truncateToTokenLimit(text, 10);
    expect(result.endsWith('...')).toBe(true);
  });

  it('does not add ellipsis when addEllipsis is false', () => {
    const text = 'a'.repeat(1000);
    const result = tokenCounterService.truncateToTokenLimit(text, 10, false);
    expect(result.endsWith('...')).toBe(false);
  });
});

describe('splitByTokens', () => {
  it('returns empty array for empty string', () => {
    expect(tokenCounterService.splitByTokens('', 100)).toEqual([]);
  });

  it('returns empty array for null input', () => {
    expect(tokenCounterService.splitByTokens(null as unknown as string, 100)).toEqual([]);
  });

  it('returns single chunk if text fits within chunkSize', () => {
    const text = 'short text';
    const result = tokenCounterService.splitByTokens(text, 1000);
    expect(result).toEqual([text]);
  });

  it('splits large text into multiple chunks', () => {
    const text = 'a'.repeat(3500); // ~1000 tokens
    const result = tokenCounterService.splitByTokens(text, 100);
    expect(result.length).toBeGreaterThan(1);
  });

  it('returns an array of strings', () => {
    const text = 'a'.repeat(3500);
    const result = tokenCounterService.splitByTokens(text, 100);
    result.forEach(chunk => expect(typeof chunk).toBe('string'));
  });
});

describe('fitsInTokenLimit', () => {
  it('returns true when text fits within limit', () => {
    expect(tokenCounterService.fitsInTokenLimit('hello', 1000)).toBe(true);
  });

  it('returns false when text exceeds limit', () => {
    const text = 'a'.repeat(3500); // ~1000 tokens
    expect(tokenCounterService.fitsInTokenLimit(text, 10)).toBe(false);
  });

  it('returns true when text exactly fits', () => {
    const text = 'a'.repeat(35); // ceil(35/3.5) = 10 tokens
    expect(tokenCounterService.fitsInTokenLimit(text, 10)).toBe(true);
  });
});

describe('getRemainingTokens', () => {
  it('returns difference between contextWindow and usedTokens', () => {
    expect(tokenCounterService.getRemainingTokens(1000, 128000)).toBe(127000);
  });

  it('returns 0 when usedTokens exceeds contextWindow', () => {
    expect(tokenCounterService.getRemainingTokens(200000, 128000)).toBe(0);
  });

  it('uses default CONTEXT_WINDOW when not specified', () => {
    expect(tokenCounterService.getRemainingTokens(0)).toBe(TOKEN_LIMITS.CONTEXT_WINDOW);
  });

  it('returns 0 when usedTokens equals contextWindow', () => {
    expect(tokenCounterService.getRemainingTokens(128000, 128000)).toBe(0);
  });
});

describe('validateContextWindow', () => {
  it('returns valid=true when texts fit within available context', () => {
    const result = tokenCounterService.validateContextWindow(['hello world']);
    expect(result.valid).toBe(true);
    expect(result.totalTokens).toBeGreaterThan(0);
    expect(result.available).toBeGreaterThan(0);
    expect(typeof result.message).toBe('string');
  });

  it('returns valid=false when texts exceed available context', () => {
    const hugeText = 'a'.repeat(TOKEN_LIMITS.CONTEXT_WINDOW * 4);
    const result = tokenCounterService.validateContextWindow([hugeText]);
    expect(result.valid).toBe(false);
    expect(result.message).toContain('exceeds');
  });

  it('uses additionalReserve to compute available tokens', () => {
    const result = tokenCounterService.validateContextWindow([], 10000);
    expect(result.available).toBe(TOKEN_LIMITS.CONTEXT_WINDOW - 10000);
  });

  it('uses default RESERVE_FOR_PROCESSING when not specified', () => {
    const result = tokenCounterService.validateContextWindow([]);
    expect(result.available).toBe(TOKEN_LIMITS.CONTEXT_WINDOW - TOKEN_LIMITS.RESERVE_FOR_PROCESSING);
  });

  it('includes "Validation passed" in success message', () => {
    const result = tokenCounterService.validateContextWindow(['hello']);
    expect(result.message).toContain('Validation passed');
  });

  it('includes "Validation failed" in failure message', () => {
    const hugeText = 'a'.repeat(TOKEN_LIMITS.CONTEXT_WINDOW * 4);
    const result = tokenCounterService.validateContextWindow([hugeText]);
    expect(result.message).toContain('Validation failed');
  });
});

describe('formatTokenCount', () => {
  it('formats tokens < 1000 as "X tokens"', () => {
    expect(tokenCounterService.formatTokenCount(500)).toBe('500 tokens');
    expect(tokenCounterService.formatTokenCount(0)).toBe('0 tokens');
    expect(tokenCounterService.formatTokenCount(999)).toBe('999 tokens');
  });

  it('formats tokens >= 1000 as "X.XK tokens"', () => {
    expect(tokenCounterService.formatTokenCount(1000)).toBe('1.0K tokens');
    expect(tokenCounterService.formatTokenCount(1500)).toBe('1.5K tokens');
    expect(tokenCounterService.formatTokenCount(128000)).toBe('128.0K tokens');
  });

  it('formats tokens >= 1000000 as "X.XXM tokens"', () => {
    expect(tokenCounterService.formatTokenCount(1000000)).toBe('1.00M tokens');
    expect(tokenCounterService.formatTokenCount(2500000)).toBe('2.50M tokens');
  });
});

describe('estimateCost', () => {
  it('returns a number', () => {
    expect(typeof tokenCounterService.estimateCost(1000, 500)).toBe('number');
  });

  it('returns 0 for zero tokens', () => {
    expect(tokenCounterService.estimateCost(0, 0)).toBe(0);
  });

  it('calculates cost based on input and output tokens', () => {
    const cost = tokenCounterService.estimateCost(1000, 1000);
    // 1K input * 0.005 + 1K output * 0.015 = 0.005 + 0.015 = 0.02
    expect(cost).toBeCloseTo(0.02, 5);
  });

  it('output tokens cost more than input tokens', () => {
    const inputCost = tokenCounterService.estimateCost(1000, 0);
    const outputCost = tokenCounterService.estimateCost(0, 1000);
    expect(outputCost).toBeGreaterThan(inputCost);
  });

  it('scales linearly with token count', () => {
    const cost1 = tokenCounterService.estimateCost(1000, 0);
    const cost2 = tokenCounterService.estimateCost(2000, 0);
    expect(cost2).toBeCloseTo(cost1 * 2, 10);
  });
});
