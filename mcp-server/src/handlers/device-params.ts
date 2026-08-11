/**
 * Device parameter handlers: list_device_params, set_device_param,
 * batch_set_device_params.
 *
 * Two facts from the 2026-08-11 spike shape all of this:
 *
 *  - A written value becomes observable about 20ms later, not immediately. So
 *    a write is confirmed by polling, and an unconfirmed write says so rather
 *    than being reported as success.
 *  - Moving a device's selected page is *visible in Bitwig* - the user sees
 *    the device change page. So anything that switches pages to read puts the
 *    original page back.
 */

import { HandlerContext, ToolResult, successResult, errorResult } from './types.js';
import { toInternal, toUser } from '../helpers/index.js';
import { AddressError, resolveTrack, resolveDevice } from '../helpers/addressing.js';
import { DAWClient } from '../daw-client.js';

/** Poll interval while waiting for a value to become observable */
const SETTLE_POLL_MS = 5;

/** Give up confirming after this long. Measured settle is ~20ms. */
const SETTLE_TIMEOUT_MS = 250;

interface ParamInfo {
  index: number;
  name: string;
  value: number;
  displayedValue: string;
}

interface PageState {
  trackIndex: number;
  deviceIndex: number;
  pageName: string;
  pageCount: number;
  selectedPageIndex: number;
  pageNames: string[];
  params: ParamInfo[];
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const readPage = (client: DAWClient, trackIndex: number, deviceIndex: number) =>
  client.send('device.listParams', { trackIndex, deviceIndex }) as Promise<PageState>;

/**
 * Wait until `check` accepts the device's state, or give up. Returns the last
 * state seen either way, plus whether it converged - never a guess about what
 * "probably" happened.
 */
async function waitFor(
  client: DAWClient,
  trackIndex: number,
  deviceIndex: number,
  check: (state: PageState) => boolean
): Promise<{ converged: boolean; state: PageState }> {
  const start = Date.now();
  let state = await readPage(client, trackIndex, deviceIndex);
  while (!check(state) && Date.now() - start < SETTLE_TIMEOUT_MS) {
    await sleep(SETTLE_POLL_MS);
    state = await readPage(client, trackIndex, deviceIndex);
  }
  return { converged: check(state), state };
}

/** Switch to a page and wait for it to actually be selected */
async function switchToPage(
  client: DAWClient,
  trackIndex: number,
  deviceIndex: number,
  pageIndex: number
): Promise<PageState> {
  await client.send('device.selectPage', { trackIndex, deviceIndex, pageIndex });
  const { state } = await waitFor(client, trackIndex, deviceIndex,
    s => s.selectedPageIndex === pageIndex);
  return state;
}

/** Resolve a page argument (name or 1-based index) against what the device has */
function resolvePageIndex(state: PageState, args: Record<string, unknown>): number | undefined {
  const wantedIndex = args.pageIndex as number | undefined;
  const wantedName = args.page as string | undefined;

  if (wantedIndex !== undefined) {
    const internal = toInternal(wantedIndex);
    if (internal < 0 || internal >= state.pageCount) {
      throw new AddressError({
        error: 'page_not_found',
        pageIndex: wantedIndex,
        pageCount: state.pageCount,
        pageNames: state.pageNames
      });
    }
    return internal;
  }

  if (wantedName === undefined) {
    return undefined;
  }

  const matches = state.pageNames
    .map((name, index) => ({ name, index }))
    .filter(p => p.name.toLowerCase() === wantedName.toLowerCase());

  if (matches.length === 0) {
    throw new AddressError({
      error: 'page_not_found',
      page: wantedName,
      pageNames: state.pageNames
    });
  }
  if (matches.length > 1) {
    throw new AddressError({
      error: 'ambiguous_page_name',
      page: wantedName,
      matches: matches.map(p => ({ pageIndex: toUser(p.index), name: p.name }))
    });
  }
  return matches[0].index;
}

/** Shape a page for the response, converting indices to 1-based */
function pageToResult(state: PageState, track: { name: string; group: string }, deviceName: string) {
  return {
    trackIndex: toUser(state.trackIndex),
    track: track.name,
    group: track.group,
    deviceIndex: toUser(state.deviceIndex),
    device: deviceName,
    pageIndex: toUser(state.selectedPageIndex),
    pageName: state.pageName,
    pageCount: state.pageCount,
    pageNames: state.pageNames,
    params: state.params.map(p => ({
      paramIndex: toUser(p.index),
      name: p.name,
      value: p.value,
      displayedValue: p.displayedValue
    }))
  };
}

/**
 * Handle list_device_params.
 *
 * Reads the selected page by default and reports what other pages exist, so a
 * caller can see the rest without paying for it. `page`/`pageIndex` reads a
 * specific one; `allPages` sweeps the lot. Both put the original page back -
 * reading should not leave the user's device somewhere else.
 */
export async function handleListDeviceParams(ctx: HandlerContext): Promise<ToolResult> {
  const { client, args } = ctx;

  try {
    const track = await resolveTrack(client, args);
    const device = await resolveDevice(client, track.trackIndex, args);
    const { trackIndex } = track;
    const { deviceIndex } = device;

    const initial = await readPage(client, trackIndex, deviceIndex);
    const originalPage = initial.selectedPageIndex;
    const wantedPage = resolvePageIndex(initial, args);
    const allPages = args.allPages === true;

    if (!allPages && (wantedPage === undefined || wantedPage === originalPage)) {
      return successResult(pageToResult(initial, track, device.name));
    }

    try {
      if (allPages) {
        const pages = [];
        for (let i = 0; i < initial.pageCount; i++) {
          const state = i === originalPage ? initial
            : await switchToPage(client, trackIndex, deviceIndex, i);
          pages.push(pageToResult(state, track, device.name));
        }
        return successResult({
          trackIndex: toUser(trackIndex),
          track: track.name,
          group: track.group,
          deviceIndex: toUser(deviceIndex),
          device: device.name,
          pageCount: initial.pageCount,
          pages
        });
      }

      const state = await switchToPage(client, trackIndex, deviceIndex, wantedPage!);
      return successResult(pageToResult(state, track, device.name));
    } finally {
      // Put the device back where it was found, even if reading threw
      if (originalPage !== undefined) {
        await switchToPage(client, trackIndex, deviceIndex, originalPage);
      }
    }
  } catch (error) {
    return toError(error);
  }
}

/**
 * Handle set_device_param. Writes one parameter and confirms it by reading
 * back, because a write response on its own has never been evidence in this
 * codebase.
 */
export async function handleSetDeviceParam(ctx: HandlerContext): Promise<ToolResult> {
  const { client, args } = ctx;

  try {
    const result = await setOneParam(client, args);
    return successResult(result);
  } catch (error) {
    return toError(error);
  }
}

/**
 * Handle batch_set_device_params. Per-item results, and a partial success is
 * reported as partial - `completed` and `failed` both, never a bare success.
 */
export async function handleBatchSetDeviceParams(ctx: HandlerContext): Promise<ToolResult> {
  const { client, args } = ctx;

  const items = args.params as Array<Record<string, unknown>> | undefined;
  if (!items || items.length === 0) {
    return errorResult('Missing required parameter: params (array of parameter writes)');
  }

  const results = [];
  const errors = [];

  for (let i = 0; i < items.length; i++) {
    try {
      results.push(await setOneParam(client, items[i]));
    } catch (error) {
      errors.push({
        item: i,
        error: error instanceof AddressError ? error.payload
          : error instanceof Error ? error.message : String(error)
      });
    }
  }

  const unconfirmed = results.filter(r => !r.confirmed).length;
  return successResult({
    completed: results.length,
    failed: errors.length,
    unconfirmed,
    results,
    errors
  });
}

/** One parameter write, resolved, written and confirmed. Throws on failure. */
async function setOneParam(client: DAWClient, args: Record<string, unknown>) {
  const value = args.value as number | undefined;
  if (value === undefined) {
    throw new Error('Missing required parameter: value (0.0 to 1.0)');
  }
  if (value < 0 || value > 1) {
    throw new Error(`value must be 0.0-1.0, got: ${value}`);
  }

  const track = await resolveTrack(client, args);
  const device = await resolveDevice(client, track.trackIndex, args);
  const { trackIndex } = track;
  const { deviceIndex } = device;

  const initial = await readPage(client, trackIndex, deviceIndex);
  const originalPage = initial.selectedPageIndex;
  const wantedPage = resolvePageIndex(initial, args);

  // A parameter lives on a page, so reaching one on another page means going
  // there first. Unlike a read, the page is left where the write happened:
  // putting it back would hide which page the caller just changed.
  const state = wantedPage === undefined || wantedPage === originalPage
    ? initial
    : await switchToPage(client, trackIndex, deviceIndex, wantedPage);

  const param = resolveParam(state, args);

  const write = await client.send('device.setParam', {
    trackIndex, deviceIndex, paramIndex: param.index, value
  }) as { name: string; valueBefore: number };

  const { converged, state: after } = await waitFor(client, trackIndex, deviceIndex,
    s => {
      const now = s.params.find(p => p.index === param.index);
      return now !== undefined && Math.abs(now.value - value) < 0.001;
    });

  const observed = after.params.find(p => p.index === param.index);

  return {
    trackIndex: toUser(trackIndex),
    track: track.name,
    group: track.group,
    deviceIndex: toUser(deviceIndex),
    device: device.name,
    pageIndex: toUser(after.selectedPageIndex),
    pageName: after.pageName,
    paramIndex: toUser(param.index),
    name: write.name,
    valueBefore: write.valueBefore,
    requested: value,
    observed: observed?.value ?? null,
    displayedValue: observed?.displayedValue ?? null,
    confirmed: converged
  };
}

/** Resolve a parameter on a page by name or 1-based index */
function resolveParam(state: PageState, args: Record<string, unknown>): ParamInfo {
  const wantedIndex = args.paramIndex as number | undefined;
  const wantedName = args.param as string | undefined;

  if (wantedIndex === undefined && wantedName === undefined) {
    throw new AddressError({
      error: 'missing_param_address',
      message: 'Give either paramIndex (1-based) or param (name)',
      available: state.params.map(p => ({ paramIndex: toUser(p.index), name: p.name }))
    });
  }

  if (wantedIndex !== undefined) {
    const internal = toInternal(wantedIndex);
    const found = state.params.find(p => p.index === internal);
    if (!found) {
      throw new AddressError({
        error: 'param_not_found',
        paramIndex: wantedIndex,
        pageName: state.pageName,
        available: state.params.map(p => ({ paramIndex: toUser(p.index), name: p.name }))
      });
    }
    return found;
  }

  const matches = state.params.filter(p => p.name.toLowerCase() === wantedName!.toLowerCase());
  if (matches.length === 0) {
    throw new AddressError({
      error: 'param_not_found',
      param: wantedName,
      pageName: state.pageName,
      message: 'Not on the selected page. Other pages exist - pass page to look there.',
      pageNames: state.pageNames,
      available: state.params.map(p => ({ paramIndex: toUser(p.index), name: p.name }))
    });
  }
  if (matches.length > 1) {
    throw new AddressError({
      error: 'ambiguous_param_name',
      param: wantedName,
      matches: matches.map(p => ({ paramIndex: toUser(p.index), name: p.name }))
    });
  }
  return matches[0];
}

/** Address errors carry structure worth keeping; everything else is a message */
function toError(error: unknown): ToolResult {
  if (error instanceof AddressError) {
    return errorResult(JSON.stringify(error.payload, null, 2));
  }
  return errorResult(error instanceof Error ? error.message : String(error));
}
