export interface MemoryConfig {
    redis_host: string;
    redis_port: number;
    redis_password: string | undefined;
    redis_enabled: boolean;
    default_ttl_seconds: number;
    max_ttl_seconds: number;
}

// ============================================================================
// Tool Input Types
// These include session_id because the MCP server requires it.
// The LLM never sees session_id — the orchestrator injects it.
// ============================================================================

export interface MemoryStoreInput {
    session_id: string;
    key: string;
    value: unknown;
    ttl_seconds?: number;
}

export interface MemoryRetrieveInput {
    session_id: string;
    key: string;
}

export interface MemoryAppendStepInput {
    session_id: string;
    summary: string;
    data?: unknown;
}

export interface MemoryGetAllStepsInput {
    session_id: string;
}

export interface MemoryListKeysInput {
    session_id: string;
}

// ============================================================================
// Tool Response Types
// These get JSON-serialized and returned to the LLM as tool output.
// ============================================================================

export interface MemoryStoreResponse {
    success: boolean;
    key: string;
    expiresInSeconds: number;
    error?: string;
}

export interface MemoryRetrieveResponse {
    found: boolean;
    value: unknown;
    availableKeys?: string[]; // Included when key not found — helps LLM recover
}

export interface MemoryAppendStepResponse {
    success: boolean;
    stepNumber: number;
    totalSteps: number;
    error?: string;
}

export interface MemoryGetAllStepsResponse {
    steps: StepEntry[];
    totalSteps: number;
}

export interface StepEntry {
    stepNumber: number;
    summary: string;
    data?: unknown;
    timestamp: string; // ISO 8601
}

export interface MemoryListKeysResponse {
    keys: string[];
    stepCount: number;
    sessionActive: boolean;
}