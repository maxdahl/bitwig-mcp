/**
 * Device handlers: list_devices
 */

import { HandlerContext, ToolResult, successResult, errorResult } from './types.js';
import { toInternal, toUser } from '../helpers/index.js';

/** Handle list_devices */
export async function handleListDevices(ctx: HandlerContext): Promise<ToolResult> {
  const { dawManager, daw, args } = ctx;

  const trackIndex = args.trackIndex as number;
  if (trackIndex === undefined) {
    return errorResult('Missing required parameter: trackIndex (1-based)');
  }

  try {
    const result = await dawManager.send('device.list', {
      trackIndex: toInternal(trackIndex)
    }, daw) as {
      devices: Array<{ index: number; [key: string]: unknown }>;
      count: number;
    };

    const devices = result.devices.map(device => ({
      ...device,
      index: toUser(device.index)
    }));

    return successResult({ trackIndex, devices, count: result.count });
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error));
  }
}
