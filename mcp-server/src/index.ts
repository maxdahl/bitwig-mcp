#!/usr/bin/env node

/**
 * Bitwig MCP Server - Entry point.
 * Bridges Claude to Bitwig Studio via MCP protocol.
 */

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { DAWClient } from './daw-client.js';
import { loadConfig } from './config.js';
import { createServer } from './server.js';

// Load configuration
const config = loadConfig();

// Create the Bitwig client (connects lazily on first use)
const client = new DAWClient('localhost', config.bitwig.port, config.mcp.requestTimeoutMs);

// Create MCP server
const server = createServer(config, client);

// Start server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`Bitwig MCP server running on stdio (Bitwig port ${config.bitwig.port})`);
}

main().catch(console.error);
