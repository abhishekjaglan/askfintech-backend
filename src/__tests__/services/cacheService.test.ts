import { jest } from '@jest/globals';

jest.mock('ioredis', () => ({
  Redis: jest.fn().mockImplementation(() => ({
    get: jest.fn(),
    setex: jest.fn(),
    del: jest.fn(),
    keys: jest.fn(),
    quit: jest.fn(),
    on: jest.fn(),
    connect: jest.fn().mockResolvedValue(undefined),
  }))
}));

jest.mock('../../utils/config', () => ({
  config: {
    redis_host: 'localhost',
    redis_port: 6379,
    redis_password: undefined,
    redis_enabled: false
  }
}));

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }
}));

import {
  cacheKey,
  cacheGet,
  cacheSet,
  cacheDel,
  cacheClearAll,
  cacheGetOrSet,
  CACHE_TTL
} from '../../services/cacheService';

beforeEach(async () => {
  jest.clearAllMocks();
  await cacheClearAll();
});

describe('CACHE_TTL', () => {
  it('has QUERY_RESULT constant', () => {
    expect(typeof CACHE_TTL.QUERY_RESULT).toBe('number');
    expect(CACHE_TTL.QUERY_RESULT).toBeGreaterThan(0);
  });

  it('has FILTER_OPTIONS constant', () => {
    expect(typeof CACHE_TTL.FILTER_OPTIONS).toBe('number');
    expect(CACHE_TTL.FILTER_OPTIONS).toBeGreaterThan(0);
  });

  it('has KPI_SUMMARY constant', () => {
    expect(typeof CACHE_TTL.KPI_SUMMARY).toBe('number');
    expect(CACHE_TTL.KPI_SUMMARY).toBeGreaterThan(0);
  });
});

describe('cacheKey', () => {
  it('returns string with "mje:" prefix', () => {
    const key = cacheKey('test', 'part1');
    expect(key.startsWith('mje:')).toBe(true);
  });

  it('includes namespace in key', () => {
    const key = cacheKey('myNamespace', 'part1');
    expect(key).toContain('myNamespace');
  });

  it('joins parts with colon', () => {
    const key = cacheKey('ns', 'a', 'b', 'c');
    expect(key).toBe('mje:ns:a:b:c');
  });

  it('handles numeric parts', () => {
    const key = cacheKey('ns', 42, 'end');
    expect(key).toBe('mje:ns:42:end');
  });
});

describe('memory cache (redis_enabled: false)', () => {
  it('cacheGet returns null for missing key', async () => {
    const result = await cacheGet('mje:missing:key');
    expect(result).toBeNull();
  });

  it('cacheSet stores a value', async () => {
    const key = cacheKey('test', 'store');
    await cacheSet(key, { data: 'hello' }, 60);
    const result = await cacheGet<{ data: string }>(key);
    expect(result).toEqual({ data: 'hello' });
  });

  it('cacheGet returns stored value after cacheSet', async () => {
    const key = cacheKey('test', 'retrieve');
    const value = { foo: 'bar', num: 42 };
    await cacheSet(key, value, 300);

    const retrieved = await cacheGet<typeof value>(key);
    expect(retrieved).toEqual(value);
  });

  it('cacheGet returns null for expired key', async () => {
    jest.useFakeTimers();
    const key = cacheKey('test', 'expiry');
    await cacheSet(key, { msg: 'expires' }, 1); // 1 second TTL

    // Verify value exists immediately after setting
    const valueBefore = await cacheGet(key);
    expect(valueBefore).toEqual({ msg: 'expires' });

    jest.advanceTimersByTime(2000); // advance 2 seconds past TTL

    const result = await cacheGet(key);
    expect(result).toBeNull();
    jest.useRealTimers();
  });

  it('cacheDel removes a stored key', async () => {
    const key = cacheKey('test', 'delete');
    await cacheSet(key, 'some value', 60);

    await cacheDel(key);

    const result = await cacheGet(key);
    expect(result).toBeNull();
  });

  it('cacheClearAll removes all mje: prefixed keys', async () => {
    const key1 = cacheKey('test', 'clear1');
    const key2 = cacheKey('test', 'clear2');
    await cacheSet(key1, 'v1', 60);
    await cacheSet(key2, 'v2', 60);

    await cacheClearAll();

    expect(await cacheGet(key1)).toBeNull();
    expect(await cacheGet(key2)).toBeNull();
  });
});

describe('cacheGetOrSet', () => {
  it('returns cached value if it exists', async () => {
    const key = cacheKey('getOrSet', 'cached');
    await cacheSet(key, { cached: true }, 60);
    const fn = jest.fn().mockResolvedValue({ cached: false } as never);

    const result = await cacheGetOrSet(key, fn as any, 60);

    expect(result).toEqual({ cached: true });
    expect(fn).not.toHaveBeenCalled();
  });

  it('calls fn and caches result when key is missing', async () => {
    const key = cacheKey('getOrSet', 'fresh');
    const fn = jest.fn().mockResolvedValue({ fresh: true } as never);

    const result = await cacheGetOrSet(key, fn as any, 60);

    expect(fn).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ fresh: true });
  });

  it('subsequent calls return cached result without calling fn again', async () => {
    const key = cacheKey('getOrSet', 'subsequent');
    const fn = jest.fn().mockResolvedValue({ value: 1 } as never);

    await cacheGetOrSet(key, fn as any, 60);
    await cacheGetOrSet(key, fn as any, 60);

    expect(fn).toHaveBeenCalledTimes(1);
  });
});
