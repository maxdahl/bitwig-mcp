/**
 * Drives the phase 2 handlers against an in-memory fake bridge.
 * Tests orchestration only - no Bitwig, no network.
 */
import {
  handleListDeviceParams, handleSetDeviceParam, handleBatchSetDeviceParams
} from '/home/max/workspace/programming/bitwig/bitwig-mcp/mcp-server/dist/handlers/device-params.js';

const SETTLE_MS = 20;   // matches what the spike measured

function makeBridge({ tracks, devices, pages, params, settleMs = SETTLE_MS }) {
  const state = {
    selectedPageIndex: 0,
    values: structuredClone(params),   // [pageIndex][paramIndex] = value
    pageSwitchLog: [],
    writeLog: []
  };
  let pendingWrite = null;

  const applyPending = () => {
    if (pendingWrite && Date.now() >= pendingWrite.at) {
      state.values[pendingWrite.page][pendingWrite.index] = pendingWrite.value;
      pendingWrite = null;
    }
  };

  return {
    state,
    async send(method, p) {
      applyPending();
      switch (method) {
        case 'track.list':
          return { tracks };
        case 'device.list':
          return { devices: devices[p.trackIndex] ?? [] };
        case 'device.listParams': {
          const page = state.selectedPageIndex;
          return {
            trackIndex: p.trackIndex, deviceIndex: p.deviceIndex,
            pageName: pages[page], pageCount: pages.length,
            selectedPageIndex: page, pageNames: pages,
            params: state.values[page].map((value, index) => ({
              index, name: `P${page}-${index}`, value,
              displayedValue: `${Math.round(value * 100)} %`
            }))
          };
        }
        case 'device.selectPage':
          state.pageSwitchLog.push(p.pageIndex);
          state.selectedPageIndex = p.pageIndex;
          return { ok: true };
        case 'device.setParam': {
          state.writeLog.push(p);
          const name = `P${state.selectedPageIndex}-${p.paramIndex}`;
          const valueBefore = state.values[state.selectedPageIndex][p.paramIndex];
          // The real bridge makes the value observable ~20ms later
          pendingWrite = {
            page: state.selectedPageIndex, index: p.paramIndex,
            value: p.value, at: Date.now() + settleMs
          };
          return { name, valueBefore };
        }
        default:
          throw new Error(`fake bridge: unexpected ${method}`);
      }
    }
  };
}

const BASE = {
  tracks: [
    { trackIndex: 0, name: 'Bass', group: 'top level', type: 'Instrument' },
    { trackIndex: 1, name: 'Bass', group: 'Synths', type: 'Instrument' },
    { trackIndex: 2, name: 'Drums', group: 'top level', type: 'Instrument' }
  ],
  devices: {
    1: [{ index: 0, name: 'Polysynth' }, { index: 1, name: 'Sub' }],
    2: [{ index: 0, name: 'Polysynth' }, { index: 1, name: 'EQ+' }, { index: 2, name: 'EQ+' }]
  },
  pages: ['Overview', 'Filter', 'Env'],
  params: [[0.1, 0.2], [0.5, 0.6], [0.9, 0.8]]
};

const run = async (handler, args, overrides = {}) => {
  const bridge = makeBridge({ ...BASE, ...overrides });
  const result = await handler({ client: bridge, config: {}, args });
  const text = result.content[0].text;
  const body = text.startsWith('Error: ') ? text.slice(7) : text;
  let data;
  try { data = JSON.parse(body); } catch { data = { message: body }; }
  return { bridge, isError: result.isError === true, data };
};

let pass = 0, fail = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  -- ${detail}` : ''}`);
  ok ? pass++ : fail++;
};

// --- addressing -----------------------------------------------------------
{
  const { isError, data } = await run(handleListDeviceParams, { track: 'Bass', deviceIndex: 1 });
  check('duplicate track name is an error, not a pick', isError && data.error === 'ambiguous_track_name');
  check('  ...and lists both candidates with their groups',
    data.matches?.length === 2 && data.matches[0].group === 'top level',
    JSON.stringify(data.matches));
}
{
  const { isError, data } = await run(handleListDeviceParams,
    { track: 'Bass', group: 'Synths', deviceIndex: 1 });
  check('group disambiguates a duplicate name', !isError && data.trackIndex === 2 && data.group === 'Synths',
    `trackIndex=${data.trackIndex} group=${data.group}`);
}
{
  const { isError, data } = await run(handleListDeviceParams,
    { trackIndex: 3, track: 'Bass', deviceIndex: 1 });
  check('index + wrong name fails loudly (stale index guard)',
    isError && data.error === 'track_name_index_mismatch', JSON.stringify(data.actualName));
}
{
  const { isError, data } = await run(handleListDeviceParams,
    { trackIndex: 3, device: 'EQ+' });
  check('duplicate device name is an error', isError && data.error === 'ambiguous_device_name',
    JSON.stringify(data.matches));
}
{
  const { isError, data } = await run(handleListDeviceParams, { deviceIndex: 1 });
  check('missing track address is an error', isError && data.error === 'missing_track_address');
}

// --- reading --------------------------------------------------------------
{
  const { isError, data, bridge } = await run(handleListDeviceParams,
    { trackIndex: 3, deviceIndex: 1 });
  check('default read returns the selected page', !isError && data.pageName === 'Overview');
  check('  ...with 1-based indices', data.pageIndex === 1 && data.params[0].paramIndex === 1,
    `pageIndex=${data.pageIndex} paramIndex=${data.params[0].paramIndex}`);
  check('  ...and the other page names', data.pageNames.length === 3);
  check('  ...without switching pages', bridge.state.pageSwitchLog.length === 0,
    JSON.stringify(bridge.state.pageSwitchLog));
}
{
  const { data, bridge } = await run(handleListDeviceParams,
    { trackIndex: 3, deviceIndex: 1, page: 'Filter' });
  check('named page is read', data.pageName === 'Filter' && data.params[0].value === 0.5);
  check('  ...and the original page is restored', bridge.state.selectedPageIndex === 0,
    `ended on ${bridge.state.selectedPageIndex}`);
}
{
  const { data, bridge } = await run(handleListDeviceParams,
    { trackIndex: 3, deviceIndex: 1, allPages: true });
  check('allPages returns every page', data.pages?.length === 3);
  check('  ...and restores the original page', bridge.state.selectedPageIndex === 0,
    `ended on ${bridge.state.selectedPageIndex}`);
}
{
  const { isError, data } = await run(handleListDeviceParams,
    { trackIndex: 3, deviceIndex: 1, page: 'Nope' });
  check('unknown page name is an error listing real ones',
    isError && data.error === 'page_not_found' && data.pageNames.length === 3);
}

// --- writing --------------------------------------------------------------
{
  const { isError, data } = await run(handleSetDeviceParam,
    { trackIndex: 3, deviceIndex: 1, paramIndex: 1, value: 0.42 });
  check('write confirms after the settle', !isError && data.confirmed === true,
    `observed=${data.observed}`);
  check('  ...and reports before/after honestly',
    data.valueBefore === 0.1 && data.observed === 0.42 && data.requested === 0.42);
}
{
  // A value that never arrives must NOT be reported as applied
  const { data } = await run(handleSetDeviceParam,
    { trackIndex: 3, deviceIndex: 1, paramIndex: 1, value: 0.42 }, { settleMs: 100000 });
  check('a write that never lands reports confirmed:false', data.confirmed === false,
    `observed=${data.observed}`);
}
{
  const { data, bridge } = await run(handleSetDeviceParam,
    { trackIndex: 3, deviceIndex: 1, page: 'Env', param: 'P2-0', value: 0.3 });
  check('write reaches a parameter on another page', data.confirmed === true && data.pageName === 'Env');
  check('  ...and leaves the device on the page it wrote to', bridge.state.selectedPageIndex === 2,
    `ended on ${bridge.state.selectedPageIndex}`);
}
{
  const { isError, data } = await run(handleSetDeviceParam,
    { trackIndex: 3, deviceIndex: 1, param: 'Cutoff', value: 0.3 });
  check('unknown parameter names the pages it did not look at',
    isError && data.error === 'param_not_found' && data.pageNames?.length === 3);
}
{
  const { isError, data } = await run(handleSetDeviceParam,
    { trackIndex: 3, deviceIndex: 1, paramIndex: 1, value: 1.5 });
  check('out-of-range value is rejected', isError, JSON.stringify(data).slice(0, 60));
}

// --- batch ----------------------------------------------------------------
{
  const { data } = await run(handleBatchSetDeviceParams, {
    params: [
      { trackIndex: 3, deviceIndex: 1, paramIndex: 1, value: 0.4 },
      { trackIndex: 3, deviceIndex: 1, paramIndex: 2, value: 0.5 },
      { track: 'Bass', deviceIndex: 1, paramIndex: 1, value: 0.6 }
    ]
  });
  check('batch reports completed and failed separately',
    data.completed === 2 && data.failed === 1, JSON.stringify({ c: data.completed, f: data.failed }));
  check('  ...and the failure keeps its structured reason',
    data.errors[0].error.error === 'ambiguous_track_name');
  check('  ...and unconfirmed is counted on its own', data.unconfirmed === 0);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
