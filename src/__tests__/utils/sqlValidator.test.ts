import { jest } from '@jest/globals';

jest.mock('../../shared/utils/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }
}));

import {
  sqlValidatorService,
  type ValidationResult,
} from '../../modules/rag/textToSql/sqlValidator';

beforeEach(() => jest.clearAllMocks());

// ---------------------------------------------------------------------------
// quickValidateSelectOnly
// ---------------------------------------------------------------------------

describe('sqlValidatorService.quickValidateSelectOnly', () => {
  it('returns true for a simple SELECT', () => {
    expect(sqlValidatorService.quickValidateSelectOnly('SELECT 1')).toBe(true);
  });

  it('returns true for SELECT with leading whitespace', () => {
    expect(sqlValidatorService.quickValidateSelectOnly('  SELECT id FROM users')).toBe(true);
  });

  it('returns true for a WITH (CTE) query', () => {
    expect(sqlValidatorService.quickValidateSelectOnly('WITH cte AS (SELECT 1) SELECT * FROM cte')).toBe(true);
  });

  it('returns false for INSERT INTO', () => {
    expect(sqlValidatorService.quickValidateSelectOnly('INSERT INTO users (name) VALUES (\'alice\')')).toBe(false);
  });

  it('returns false for UPDATE … SET', () => {
    expect(sqlValidatorService.quickValidateSelectOnly('UPDATE users SET name = \'bob\' WHERE id = 1')).toBe(false);
  });

  it('returns false for DELETE FROM', () => {
    expect(sqlValidatorService.quickValidateSelectOnly('DELETE FROM users WHERE id = 1')).toBe(false);
  });

  it('returns false for DROP TABLE', () => {
    expect(sqlValidatorService.quickValidateSelectOnly('DROP TABLE users')).toBe(false);
  });

  it('returns false for TRUNCATE', () => {
    expect(sqlValidatorService.quickValidateSelectOnly('TRUNCATE users')).toBe(false);
  });

  it('returns false for ALTER TABLE', () => {
    expect(sqlValidatorService.quickValidateSelectOnly('ALTER TABLE users ADD COLUMN age INT')).toBe(false);
  });

  it('returns false for CREATE TABLE', () => {
    expect(sqlValidatorService.quickValidateSelectOnly('CREATE TABLE t (id INT)')).toBe(false);
  });

  it('returns false for GRANT', () => {
    expect(sqlValidatorService.quickValidateSelectOnly('GRANT SELECT ON users TO public')).toBe(false);
  });

  it('returns false for REVOKE', () => {
    expect(sqlValidatorService.quickValidateSelectOnly('REVOKE SELECT ON users FROM public')).toBe(false);
  });

  it('returns false for an empty string', () => {
    expect(sqlValidatorService.quickValidateSelectOnly('')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// estimateQueryComplexity
// ---------------------------------------------------------------------------

describe('sqlValidatorService.estimateQueryComplexity', () => {
  it('returns a base score of 1 for a trivial SELECT', () => {
    const { score, reasons } = sqlValidatorService.estimateQueryComplexity('SELECT 1');
    expect(score).toBe(1);
    expect(reasons).toHaveLength(0);
  });

  it('increments score for each JOIN', () => {
    const sql = 'SELECT * FROM a JOIN b ON a.id = b.id JOIN c ON b.id = c.id';
    const { score, reasons } = sqlValidatorService.estimateQueryComplexity(sql);
    expect(score).toBeGreaterThan(1);
    expect(reasons.some(r => r.includes('JOIN'))).toBe(true);
  });

  it('adds complexity for GROUP BY', () => {
    const sql = 'SELECT name, COUNT(*) FROM users GROUP BY name';
    const { score, reasons } = sqlValidatorService.estimateQueryComplexity(sql);
    expect(score).toBeGreaterThan(1);
    expect(reasons.some(r => r.includes('GROUP BY'))).toBe(true);
  });

  it('adds complexity for scalar aggregate subqueries (capped at +2)', () => {
    const sql =
      'SELECT *, (SELECT COUNT(*) FROM orders WHERE orders.user_id = users.id) AS cnt FROM users';
    const { score, reasons } = sqlValidatorService.estimateQueryComplexity(sql);
    expect(score).toBeGreaterThan(1);
    expect(reasons.some(r => r.includes('scalar aggregate subquery'))).toBe(true);
  });

  it('adds complexity for complex (non-scalar) subqueries', () => {
    const sql = 'SELECT * FROM users WHERE id IN (SELECT id FROM admins WHERE active = true)';
    const { score, reasons } = sqlValidatorService.estimateQueryComplexity(sql);
    expect(score).toBeGreaterThan(1);
    expect(reasons.some(r => /subquery/i.test(r))).toBe(true);
  });

  it('adds complexity for CTEs', () => {
    const sql = 'WITH cte AS (SELECT 1 AS val) SELECT * FROM cte';
    const { score, reasons } = sqlValidatorService.estimateQueryComplexity(sql);
    expect(score).toBeGreaterThan(1);
    expect(reasons.some(r => r.includes('CTE') || r.includes('Common Table'))).toBe(true);
  });

  it('adds complexity for DISTINCT', () => {
    const sql = 'SELECT DISTINCT name FROM users';
    const { score, reasons } = sqlValidatorService.estimateQueryComplexity(sql);
    expect(score).toBeGreaterThan(1);
    expect(reasons.some(r => r.includes('DISTINCT'))).toBe(true);
  });

  it('adds complexity for window functions', () => {
    const sql = 'SELECT name, ROW_NUMBER() OVER (PARTITION BY dept ORDER BY salary) FROM employees';
    const { score, reasons } = sqlValidatorService.estimateQueryComplexity(sql);
    expect(score).toBeGreaterThan(1);
    expect(reasons.some(r => r.includes('Window'))).toBe(true);
  });

  it('caps the score at 10', () => {
    // Construct a highly complex query
    const sql = [
      'WITH cte AS (SELECT 1)',
      'SELECT DISTINCT a.*, (SELECT COUNT(*) FROM b WHERE b.id = a.id), ROW_NUMBER() OVER (ORDER BY a.id)',
      'FROM a',
      'JOIN b ON a.id = b.id',
      'JOIN c ON b.id = c.id',
      'JOIN d ON c.id = d.id',
      'JOIN e ON d.id = e.id',
      'JOIN f ON e.id = f.id',
      'WHERE a.name LIKE \'%test%\'',
      'GROUP BY a.id',
    ].join(' ');
    const { score } = sqlValidatorService.estimateQueryComplexity(sql);
    expect(score).toBeLessThanOrEqual(10);
  });
});

// ---------------------------------------------------------------------------
// validateSelectQuery
// ---------------------------------------------------------------------------

describe('validateSelectQuery', () => {
  it('validates a simple SELECT query as valid', async () => {
    const result: ValidationResult = await validateSelectQuery('SELECT 1');
    expect(result.isValid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it('rejects an empty string', async () => {
    const result = await validateSelectQuery('');
    expect(result.isValid).toBe(false);
    expect(result.errors.some(e => /empty/i.test(e))).toBe(true);
  });

  it('rejects an INSERT statement', async () => {
    const result = await validateSelectQuery("INSERT INTO users (name) VALUES ('alice')");
    expect(result.isValid).toBe(false);
  });

  it('rejects a DELETE statement', async () => {
    const result = await validateSelectQuery('DELETE FROM users WHERE id = 1');
    expect(result.isValid).toBe(false);
  });

  it('rejects a DROP TABLE statement', async () => {
    const result = await validateSelectQuery('DROP TABLE users');
    expect(result.isValid).toBe(false);
  });

  it('rejects multiple statements separated by semicolons', async () => {
    const result = await validateSelectQuery('SELECT 1; SELECT 2');
    expect(result.isValid).toBe(false);
    expect(result.errors.some(e => /multiple/i.test(e))).toBe(true);
  });

  it('accepts a valid SELECT with a trailing semicolon', async () => {
    const result = await validateSelectQuery('SELECT id, name FROM users;');
    expect(result.isValid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it('rejects COPY TO dangerous pattern', async () => {
    const result = await validateSelectQuery("COPY users TO '/tmp/dump.csv'");
    expect(result.isValid).toBe(false);
  });

  it('returns a ValidationResult object for a query with a function call', async () => {
    const result = await validateSelectQuery('SELECT now()');
    expect(result).toHaveProperty('isValid');
    expect(result).toHaveProperty('errors');
    expect(result).toHaveProperty('warnings');
    expect(Array.isArray(result.errors)).toBe(true);
  });

  it('validates a SELECT with JOIN as valid', async () => {
    const result = await validateSelectQuery(
      'SELECT u.id, o.total FROM users u JOIN orders o ON u.id = o.user_id'
    );
    expect(result.isValid).toBe(true);
  });

  it('validates a SELECT with GROUP BY as valid', async () => {
    const result = await validateSelectQuery(
      'SELECT status, COUNT(*) FROM tasks GROUP BY status'
    );
    expect(result.isValid).toBe(true);
  });
});
