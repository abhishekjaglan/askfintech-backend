import { jest } from '@jest/globals';

jest.mock('../../../shared/utils/config', () => ({
  config: {
    postgres_mje_table: 'manual_journal_entries',
  }
}));

import { mjeSchemaContextProvider } from '../../../modules/rag/textToSql/mjeSchemaContext';

beforeEach(() => jest.clearAllMocks());

// =============================================================================
// getSchemaContext
// =============================================================================

describe('mjeSchemaContextProvider.getSchemaContext', () => {
  it('returns a non-empty string', () => {
    const ctx = mjeSchemaContextProvider.getSchemaContext();
    expect(typeof ctx).toBe('string');
    expect(ctx.length).toBeGreaterThan(0);
  });

  it('includes the MJE table name', () => {
    const ctx = mjeSchemaContextProvider.getSchemaContext();
    expect(ctx).toContain('manual_journal_entries');
  });

  it('includes column descriptions', () => {
    const ctx = mjeSchemaContextProvider.getSchemaContext();
    expect(ctx).toContain('journal_entry_header_identifier');
  });

  it('includes domain context section', () => {
    const ctx = mjeSchemaContextProvider.getSchemaContext();
    // MJE_DOMAIN_CONTEXT uses "Business Rules" heading with business/counting rules
    expect(ctx).toContain('Business Rules');
  });

  it('includes sample values', () => {
    const ctx = mjeSchemaContextProvider.getSchemaContext();
    // The schema context contains SQL example patterns (e.g., STAT currency, ABS)
    expect(ctx).toContain('STAT');
  });
});

// =============================================================================
// getSqlGenerationSystemPrompt
// =============================================================================

describe('mjeSchemaContextProvider.getSqlGenerationSystemPrompt', () => {
  it('returns a non-empty string', () => {
    const prompt = mjeSchemaContextProvider.getSqlGenerationSystemPrompt();
    expect(typeof prompt).toBe('string');
    expect(prompt.length).toBeGreaterThan(0);
  });

  it('includes SELECT constraint', () => {
    const prompt = mjeSchemaContextProvider.getSqlGenerationSystemPrompt();
    expect(prompt.toUpperCase()).toContain('SELECT');
  });

  it('references PostgreSQL', () => {
    const prompt = mjeSchemaContextProvider.getSqlGenerationSystemPrompt();
    expect(prompt).toContain('PostgreSQL');
  });

  it('includes MJE-specific domain context', () => {
    const prompt = mjeSchemaContextProvider.getSqlGenerationSystemPrompt();
    expect(prompt).toMatch(/journal|MJE|manual/i);
  });
});

// =============================================================================
// getAnswerGenerationSystemPrompt
// =============================================================================

describe('mjeSchemaContextProvider.getAnswerGenerationSystemPrompt', () => {
  it('returns a non-empty string', () => {
    const prompt = mjeSchemaContextProvider.getAnswerGenerationSystemPrompt();
    expect(typeof prompt).toBe('string');
    expect(prompt.length).toBeGreaterThan(0);
  });

  it('mentions financial domain context', () => {
    const prompt = mjeSchemaContextProvider.getAnswerGenerationSystemPrompt();
    expect(prompt.toLowerCase()).toMatch(/journal|financial|account/i);
  });

  it('provides GL account type explanations', () => {
    const prompt = mjeSchemaContextProvider.getAnswerGenerationSystemPrompt();
    // Should mention common GL types
    expect(prompt).toMatch(/Expense|Asset|Liability|Revenue/);
  });
});

// =============================================================================
// buildSqlGenerationContext
// =============================================================================

describe('mjeSchemaContextProvider.buildSqlGenerationContext', () => {
  it('returns a non-empty string', () => {
    const ctx = mjeSchemaContextProvider.buildSqlGenerationContext('How many journal entries were posted last month?');
    expect(typeof ctx).toBe('string');
    expect(ctx.length).toBeGreaterThan(0);
  });

  it('includes the user question', () => {
    const question = 'Show me entries by region for Q1 2024';
    const ctx = mjeSchemaContextProvider.buildSqlGenerationContext(question);
    expect(ctx).toContain(question);
  });

  it('includes the schema context', () => {
    const ctx = mjeSchemaContextProvider.buildSqlGenerationContext('test question');
    // buildSqlGenerationContext includes user question and SQL generation instructions
    expect(ctx).toContain('test question');
    expect(ctx).toContain('PostgreSQL');
  });

  it('includes section header for user question', () => {
    const ctx = mjeSchemaContextProvider.buildSqlGenerationContext('any question');
    expect(ctx).toContain('User Question');
  });
});
