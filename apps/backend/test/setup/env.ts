/**
 * Jest setupFiles - loads .env.test before any imports
 *
 * This file runs via Jest's `setupFiles` option, which executes
 * BEFORE the test framework is installed. This ensures environment
 * variables are set before any modules are imported.
 */
import * as dotenv from 'dotenv';
import { testDatabaseTarget } from './test-database-target';
import * as path from 'path';

const envPath = path.resolve(__dirname, '../../.env.test');
dotenv.config({ path: envPath });

// Deterministic MCP OAuth client IDs for tests.
// These are supplied in code so the auth policy work can be tested
// without requiring tracked env file changes first.
process.env.AUTH0_MCP_CLAUDE_CLIENT_ID ??= 'test-claude-client';
process.env.AUTH0_MCP_CODEX_CLIENT_ID ??= 'test-codex-client';
process.env.AUTH0_MCP_FALLBACK_CLIENT_ID ??= 'test-fallback-client';
process.env.AUTH0_MCP_PUBLIC_CLIENT_ID ??= process.env.AUTH0_MCP_FALLBACK_CLIENT_ID;

// Validate before importing the app, which can load a development .env.local.
process.env.DATABASE_URL = testDatabaseTarget().databaseUrl;
