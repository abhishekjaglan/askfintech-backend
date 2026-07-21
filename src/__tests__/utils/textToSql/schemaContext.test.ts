import { jest } from '@jest/globals';

jest.mock('../../../utils/config', () => ({
  config: {
    postgres_close_tasks_table: 'close_tasks',
    postgres_mje_table: 'manual_journal_entries',
  }
}));

jest.mock('../../../database/postgres', () => ({
  PostgresConnection: {
    executeQuery: jest.fn(),
    getTableSchema: jest.fn(),
    getSampleRows: jest.fn(),
  }
}));

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }
}));

import {
  getCloseTasksSchemaContext,
  getSqlGenerationSystemPrompt,
  getAnswerGenerationSystemPrompt,
  formatResultsAsMarkdown,
  buildSqlGenerationContext,
  getDynamicSchemaContext,
} from '../../../utils/textToSql/schemaContext';
import { PostgresConnection } from '../../../database/postgres';

beforeEach(() => jest.clearAllMocks());

// =============================================================================
// getCloseTasksSchemaContext
// =============================================================================

describe('getCloseTasksSchemaContext', () => {
  it('returns a non-empty string', () => {
    const ctx = getCloseTasksSchemaContext();
    expect(typeof ctx).toBe('string');
    expect(ctx.length).toBeGreaterThan(0);
  });

  it('includes table name reference', () => {
    const ctx = getCloseTasksSchemaContext();
    expect(ctx).toContain('close_tasks');
  });

  it('includes column information', () => {
    const ctx = getCloseTasksSchemaContext();
    expect(ctx).toContain('close_day');
  });

  it('includes domain context section', () => {
    const ctx = getCloseTasksSchemaContext();
    expect(ctx).toContain('Domain Context');
  });

  it('includes "Yes" for nullable columns', () => {
    const ctx = getCloseTasksSchemaContext();
    expect(ctx).toContain('Yes');
  });
});

// =============================================================================
// getSqlGenerationSystemPrompt
// =============================================================================

describe('getSqlGenerationSystemPrompt', () => {
  it('returns a non-empty string', () => {
    const prompt = getSqlGenerationSystemPrompt();
    expect(typeof prompt).toBe('string');
    expect(prompt.length).toBeGreaterThan(0);
  });

  it('mentions SELECT statements as only allowed query type', () => {
    const prompt = getSqlGenerationSystemPrompt();
    expect(prompt.toUpperCase()).toContain('SELECT');
  });

  it('mentions PostgreSQL', () => {
    const prompt = getSqlGenerationSystemPrompt();
    expect(prompt).toContain('PostgreSQL');
  });
});

// =============================================================================
// getAnswerGenerationSystemPrompt
// =============================================================================

describe('getAnswerGenerationSystemPrompt', () => {
  it('returns a non-empty string', () => {
    const prompt = getAnswerGenerationSystemPrompt();
    expect(typeof prompt).toBe('string');
    expect(prompt.length).toBeGreaterThan(0);
  });

  it('references financial domain context', () => {
    const prompt = getAnswerGenerationSystemPrompt();
    expect(prompt.toLowerCase()).toMatch(/financial|close task/i);
  });
});

// =============================================================================
// formatResultsAsMarkdown
// =============================================================================

describe('formatResultsAsMarkdown', () => {
  it('returns "Query returned no results." for empty rows', () => {
    const result = formatResultsAsMarkdown([], []);
    expect(result).toBe('Query returned no results.');
  });

  it('formats rows with field names as markdown table', () => {
    const rows = [{ name: 'Alice', count: 5 }];
    const fields = [{ name: 'name' }, { name: 'count' }];
    const result = formatResultsAsMarkdown(rows, fields);
    expect(result).toContain('name');
    expect(result).toContain('count');
    expect(result).toContain('Alice');
    expect(result).toContain('5');
  });

  it('includes markdown table header separator', () => {
    const rows = [{ id: 1, label: 'test' }];
    const fields = [{ name: 'id' }, { name: 'label' }];
    const result = formatResultsAsMarkdown(rows, fields);
    expect(result).toMatch(/[-|]+/);
  });

  it('handles multiple rows correctly', () => {
    const rows = [
      { day: 'Day 01', task: 'Revenue Accrual' },
      { day: 'Day 02', task: 'Backlog Review' },
    ];
    const fields = [{ name: 'day' }, { name: 'task' }];
    const result = formatResultsAsMarkdown(rows, fields);
    expect(result).toContain('Day 01');
    expect(result).toContain('Day 02');
  });

  it('renders NULL for null values', () => {
    const rows = [{ name: null, value: 0 }];
    const fields = [{ name: 'name' }, { name: 'value' }];
    const result = formatResultsAsMarkdown(rows, fields);
    expect(result).toContain('NULL');
  });

  it('renders NULL for undefined values', () => {
    const rows = [{ name: undefined, value: 1 }];
    const fields = [{ name: 'name' }, { name: 'value' }];
    const result = formatResultsAsMarkdown(rows, fields);
    expect(result).toContain('NULL');
  });

  it('formats Date values as ISO-like string without T separator', () => {
    const date = new Date('2024-01-15T10:30:00.000Z');
    const rows = [{ created_at: date }];
    const fields = [{ name: 'created_at' }];
    const result = formatResultsAsMarkdown(rows, fields);
    // Date should be formatted as 'YYYY-MM-DD HH:MM:SS' (T replaced with space)
    expect(result).toContain('2024-01-15');
  });

  it('escapes pipe characters in values', () => {
    const rows = [{ name: 'A|B', value: 1 }];
    const fields = [{ name: 'name' }, { name: 'value' }];
    const result = formatResultsAsMarkdown(rows, fields);
    expect(result).toContain('\\|');
  });

  it('shows truncation note when more than 50 rows', () => {
    const rows = Array.from({ length: 55 }, (_, i) => ({ id: i, name: `user${i}` }));
    const fields = [{ name: 'id' }, { name: 'name' }];
    const result = formatResultsAsMarkdown(rows, fields);
    expect(result).toContain('more rows');
    expect(result).toContain('5');
  });

  it('does not show truncation note for exactly 50 rows', () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({ id: i }));
    const fields = [{ name: 'id' }];
    const result = formatResultsAsMarkdown(rows, fields);
    expect(result).not.toContain('more rows');
  });
});

// =============================================================================
// buildSqlGenerationContext
// =============================================================================

describe('buildSqlGenerationContext', () => {
  it('returns a non-empty string', () => {
    const ctx = buildSqlGenerationContext('How many tasks are overdue?');
    expect(typeof ctx).toBe('string');
    expect(ctx.length).toBeGreaterThan(0);
  });

  it('includes the user question in the context', () => {
    const question = 'How many tasks are overdue?';
    const ctx = buildSqlGenerationContext(question);
    expect(ctx).toContain(question);
  });

  it('includes the schema context', () => {
    const ctx = buildSqlGenerationContext('test question');
    expect(ctx).toContain('close_tasks');
  });
});

// =============================================================================
// getDynamicSchemaContext
// =============================================================================

describe('getDynamicSchemaContext', () => {
  it('returns a formatted schema string with columns', async () => {
    const mockColumns = [
      { column_name: 'id', data_type: 'integer', is_nullable: 'NO' },
      { column_name: 'name', data_type: 'varchar', is_nullable: 'YES' },
    ];
    const mockSampleRows = [
      { id: 1, name: 'Alice' },
      { id: 2, name: 'Bob' },
    ];

    jest.mocked((PostgresConnection as any).getTableSchema).mockResolvedValue(mockColumns);
    jest.mocked((PostgresConnection as any).getSampleRows).mockResolvedValue(mockSampleRows);

    const result = await getDynamicSchemaContext('users');

    expect(result).toContain('users');
    expect(result).toContain('id');
    expect(result).toContain('name');
    expect(result).toContain('integer');
  });

  it('includes sample data section when rows are returned', async () => {
    jest.mocked((PostgresConnection as any).getTableSchema).mockResolvedValue([
      { column_name: 'id', data_type: 'integer', is_nullable: 'NO' },
    ]);
    jest.mocked((PostgresConnection as any).getSampleRows).mockResolvedValue([{ id: 1 }]);

    const result = await getDynamicSchemaContext('test_table');

    expect(result).toContain('Sample Data');
  });

  it('does not include sample data section when no rows', async () => {
    jest.mocked((PostgresConnection as any).getTableSchema).mockResolvedValue([
      { column_name: 'id', data_type: 'integer', is_nullable: 'NO' },
    ]);
    jest.mocked((PostgresConnection as any).getSampleRows).mockResolvedValue([]);

    const result = await getDynamicSchemaContext('empty_table');

    expect(result).not.toContain('Sample Data');
  });

  it('throws when database query fails', async () => {
    jest.mocked((PostgresConnection as any).getTableSchema).mockRejectedValue(
      new Error('Connection failed')
    );

    await expect(getDynamicSchemaContext('broken_table')).rejects.toThrow(
      'Could not retrieve schema for table broken_table'
    );
  });
});

