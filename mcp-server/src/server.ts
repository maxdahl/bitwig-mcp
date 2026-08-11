/**
 * MCP Server setup and request routing.
 * Uses registry pattern for tool handlers.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { DAWClient } from './daw-client.js';
import { Config, isToolEnabled } from './config.js';
import { createToolDefinitions } from './tools/index.js';
import { HandlerContext, ToolResult, errorResult } from './handlers/types.js';

// Import handlers from domain modules
import { handleGetProjectInfo } from './handlers/project.js';
import { handleListTracks, handleBatchCreateTracks, handleBatchSetTrackProperties, handleBatchDeleteTracks } from './handlers/tracks.js';
import { handleBatchListClips, handleBatchCreateClips, handleBatchDeleteClips, handleSetClipLength } from './handlers/clips.js';
import { handleBatchGetNotes, handleBatchSetNotes, handleBatchClearNotes, handleBatchMoveNotes, handleBatchSetNoteProperties, handleTransposeClip, handleTransposeRange } from './handlers/notes.js';
import { handleGetClipStats } from './handlers/analysis.js';
import { handleBatchCreateEuclidPattern } from './handlers/euclid.js';
import { handleListDevices } from './handlers/devices.js';
import {
  handleListDeviceParams,
  handleSetDeviceParam,
  handleBatchSetDeviceParams
} from './handlers/device-params.js';

/** Handler type for tools that need HandlerContext */
type ToolHandler = (ctx: HandlerContext) => Promise<ToolResult>;

/** Build the tool registry */
function createToolRegistry(): Map<string, ToolHandler> {
  return new Map<string, ToolHandler>([
    // Project
    ['get_project_info', handleGetProjectInfo],

    // Devices
    ['list_devices', handleListDevices],
    ['list_device_params', handleListDeviceParams],
    ['set_device_param', handleSetDeviceParam],
    ['batch_set_device_params', handleBatchSetDeviceParams],

    // Tracks
    ['list_tracks', handleListTracks],
    ['batch_create_tracks', handleBatchCreateTracks],
    ['batch_set_track_properties', handleBatchSetTrackProperties],
    ['batch_delete_tracks', handleBatchDeleteTracks],

    // Clips
    ['batch_list_clips', handleBatchListClips],
    ['batch_create_clips', handleBatchCreateClips],
    ['batch_delete_clips', handleBatchDeleteClips],
    ['set_clip_length', handleSetClipLength],

    // Notes
    ['batch_get_notes', handleBatchGetNotes],
    ['batch_set_notes', handleBatchSetNotes],
    ['batch_clear_notes', handleBatchClearNotes],
    ['batch_move_notes', handleBatchMoveNotes],
    ['batch_set_note_properties', handleBatchSetNoteProperties],
    ['transpose_clip', handleTransposeClip],
    ['transpose_range', handleTransposeRange],

    // Analysis
    ['get_clip_stats', handleGetClipStats],

    // Generative
    ['batch_create_euclid_pattern', handleBatchCreateEuclidPattern],
  ]);
}

/** Create and configure the MCP server */
export function createServer(config: Config, client: DAWClient): Server {
  const server = new Server(
    {
      name: 'bitwig-mcp',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  const tools = createToolDefinitions(config);
  const toolRegistry = createToolRegistry();

  // Handle list tools request (filter by config)
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const enabledTools = tools.filter(tool => isToolEnabled(config, tool.name));
    return { tools: enabledTools };
  });

  // Handle tool calls
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const safeArgs = (args ?? {}) as Record<string, unknown>;

    // Look up handler in registry
    const handler = toolRegistry.get(name);
    if (!handler) {
      return errorResult(`Unknown tool: ${name}`);
    }

    try {
      const ctx: HandlerContext = { client, config, args: safeArgs };
      return await handler(ctx);
    } catch (error) {
      return handleError(error, client);
    }
  });

  return server;
}

/** Handle errors with helpful messages */
function handleError(error: unknown, client: DAWClient): ToolResult {
  const errorMessage = error instanceof Error ? error.message : String(error);

  // Check if it's a connection error
  if (errorMessage.includes('ECONNREFUSED') || errorMessage.includes('Connection')) {
    return {
      content: [
        {
          type: 'text',
          text: 'Error: Could not connect to Bitwig Studio. Make sure:\n' +
                '1. Bitwig Studio is running\n' +
                '2. The Bitwig MCP Bridge extension is enabled\n' +
                `3. The extension is listening on port ${client.port}`,
        },
      ],
      isError: true,
    };
  }

  return errorResult(errorMessage);
}
