/**
 * Project-level handlers: get_project_info
 */

import { HandlerContext, ToolResult, successResult, errorResult } from './types.js';
import { getStepSize } from '../config.js';

/**
 * Handle get_project_info - BPM, time signature, playback state, and the note grid.
 *
 * Also serves as the connection check: if Bitwig isn't running or the extension
 * isn't enabled, this fails with the connection error built in server.ts.
 */
export async function handleGetProjectInfo(ctx: HandlerContext): Promise<ToolResult> {
  const { client, config } = ctx;

  try {
    const result = await client.send('project.getInfo', {}) as Record<string, unknown>;

    return successResult({
      ...result,
      grid: {
        resolution: config.gridResolution,
        stepSize: getStepSize(config),
        unit: `1/${config.gridResolution}th note`
      }
    });
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  }
}
