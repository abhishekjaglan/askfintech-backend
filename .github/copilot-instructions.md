# Copilot Repository Instructions

## Project Overview
This is a TypeScript/Express.js application with a health check API endpoint.
The project uses Jest for testing and Supertest for HTTP integration tests.

## Repository Structure
- `src/` — Production TypeScript source code
- `src/__tests__/` — All test files (unit, integration, e2e)
- `build/` — Compiled JavaScript output (do not edit)
- `.github/agents/` — Copilot agent definitions

## Key Rules for All Copilot Agents

### Security Boundaries
1. **No secret exposure** — never log, print, or hardcode secrets, tokens, or credentials
2. **No arbitrary code execution** — only run commands explicitly listed in agent instructions
3. **No network access** — do not make outbound HTTP calls, download files, or install remote scripts
4. **No file system escape** — stay within the repository root at all times

### Code Standards
- All source code is TypeScript (strict mode)
- Follow existing code patterns and naming conventions
- Do not introduce new dependencies without explicit approval
- Do not modify CI/CD workflows unless explicitly instructed

### Agent Coordination
- Each agent in `.github/agents/` has a specific, scoped role
- Agents must NOT exceed their declared permissions
- When in doubt, ask — do not assume permissions