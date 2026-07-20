import {
  AgentType,
  isValidAgent,
  getAgentConfig,
  getEnabledAgents,
  AGENT_CONFIGS
} from '../../types/agent.types';

describe('AgentType enum', () => {
  it('has CONFLUENCE value', () => {
    expect(AgentType.CONFLUENCE).toBe('confluence');
  });

  it('has MONTH_END_CLOSE value', () => {
    expect(AgentType.MONTH_END_CLOSE).toBe('month_end_close');
  });

  it('has MANUAL_JOURNAL_ENTRIES value', () => {
    expect(AgentType.MANUAL_JOURNAL_ENTRIES).toBe('manual_journal_entries');
  });

  it('has MISC_MCP value', () => {
    expect(AgentType.MISC_MCP).toBe('misc_mcp');
  });

  it('has exactly 4 values', () => {
    expect(Object.values(AgentType)).toHaveLength(4);
  });
});

describe('isValidAgent', () => {
  it('returns true for valid AgentType values', () => {
    expect(isValidAgent('confluence')).toBe(true);
    expect(isValidAgent('month_end_close')).toBe(true);
    expect(isValidAgent('manual_journal_entries')).toBe(true);
    expect(isValidAgent('misc_mcp')).toBe(true);
  });

  it('returns false for invalid values', () => {
    expect(isValidAgent('invalid')).toBe(false);
    expect(isValidAgent('')).toBe(false);
    expect(isValidAgent('CONFLUENCE')).toBe(false);
    expect(isValidAgent('unknown_agent')).toBe(false);
  });
});

describe('getAgentConfig', () => {
  it('returns config for CONFLUENCE', () => {
    const config = getAgentConfig(AgentType.CONFLUENCE);
    expect(config.type).toBe(AgentType.CONFLUENCE);
    expect(config.name).toBeDefined();
    expect(config.description).toBeDefined();
    expect(config.enabled).toBeDefined();
    expect(config.strategy).toBeDefined();
  });

  it('returns config for MONTH_END_CLOSE', () => {
    const config = getAgentConfig(AgentType.MONTH_END_CLOSE);
    expect(config.type).toBe(AgentType.MONTH_END_CLOSE);
    expect(config.strategy).toBe('sql');
  });

  it('returns config for MANUAL_JOURNAL_ENTRIES', () => {
    const config = getAgentConfig(AgentType.MANUAL_JOURNAL_ENTRIES);
    expect(config.type).toBe(AgentType.MANUAL_JOURNAL_ENTRIES);
    expect(config.strategy).toBe('sql');
  });

  it('returns config for MISC_MCP', () => {
    const config = getAgentConfig(AgentType.MISC_MCP);
    expect(config.type).toBe(AgentType.MISC_MCP);
    expect(config.strategy).toBe('mcp');
  });

  it('returns config with all required fields', () => {
    const config = getAgentConfig(AgentType.CONFLUENCE);
    expect(config).toHaveProperty('type');
    expect(config).toHaveProperty('name');
    expect(config).toHaveProperty('description');
    expect(config).toHaveProperty('enabled');
    expect(config).toHaveProperty('strategy');
  });

  it('throws for an invalid agent type', () => {
    expect(() => getAgentConfig('invalid' as AgentType)).toThrow();
  });
});

describe('getEnabledAgents', () => {
  it('returns an array of agent configs', () => {
    const agents = getEnabledAgents();
    expect(Array.isArray(agents)).toBe(true);
  });

  it('returns all 4 agents (all enabled by default)', () => {
    const agents = getEnabledAgents();
    expect(agents).toHaveLength(4);
  });

  it('only returns agents with enabled=true', () => {
    const agents = getEnabledAgents();
    agents.forEach(agent => expect(agent.enabled).toBe(true));
  });

  it('includes all agent types', () => {
    const agents = getEnabledAgents();
    const types = agents.map(a => a.type);
    expect(types).toContain(AgentType.CONFLUENCE);
    expect(types).toContain(AgentType.MONTH_END_CLOSE);
    expect(types).toContain(AgentType.MANUAL_JOURNAL_ENTRIES);
    expect(types).toContain(AgentType.MISC_MCP);
  });
});

describe('AGENT_CONFIGS', () => {
  it('contains all 4 agent types', () => {
    expect(AGENT_CONFIGS).toHaveProperty(AgentType.CONFLUENCE);
    expect(AGENT_CONFIGS).toHaveProperty(AgentType.MONTH_END_CLOSE);
    expect(AGENT_CONFIGS).toHaveProperty(AgentType.MANUAL_JOURNAL_ENTRIES);
    expect(AGENT_CONFIGS).toHaveProperty(AgentType.MISC_MCP);
  });

  it('CONFLUENCE uses aisearch strategy', () => {
    expect(AGENT_CONFIGS[AgentType.CONFLUENCE].strategy).toBe('aisearch');
  });
});
