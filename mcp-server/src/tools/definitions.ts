/**
 * MCP Tool definitions (JSON schemas).
 */

import { Tool } from '@modelcontextprotocol/sdk/types.js';
import { Config } from '../config.js';

/** Generate tool definitions (some depend on config values) */
export function createToolDefinitions(config: Config): Tool[] {
  return [
    // Project tools
    {
      name: 'get_project_info',
      description: 'Get current project information: BPM, time signature, playback state, and the note grid. ' +
        'Call this first to orient - it also confirms Bitwig is connected, and the returned grid gives the ' +
        'stepSize that note positions and durations snap to (Bitwig quantizes notes to the grid).',
      inputSchema: {
        type: 'object',
        properties: {},
        required: []
      }
    },
    // Track tools
    {
      name: 'list_tracks',
      description: 'List all tracks in the project with their properties',
      inputSchema: { type: 'object', properties: {}, required: [] }
    },

    // Device tools
    {
      name: 'list_devices',
      description: 'List the device chain on a track, in chain order: name, enabled state, plugin/native type, preset name, and what each device contains (hasDrumPads, hasLayers, hasSlots, slotNames, isNested). Bitwig exposes no device class or ID, and name is whatever the user or preset called it - so hasDrumPads is what tells you a device is a Drum Machine, not the name.',
      inputSchema: {
        type: 'object',
        properties: {
          trackIndex: { type: 'integer', description: 'Track number, 1-based' }
        },
        required: ['trackIndex']
      }
    },

    {
      name: 'list_device_params',
      description: 'Read a device\'s remote control parameters. Returns the device\'s currently selected parameter page (up to 8 controls with names, normalised values and displayed values) plus the names of its other pages, so you can see what else exists without fetching it. Pass page or pageIndex for a specific page, or allPages for every page (slower, and it moves the device through each page in Bitwig before putting it back). Address the track and device by name or by index - name survives arrangement edits, index does not.',
      inputSchema: {
        type: 'object',
        properties: {
          trackIndex: { type: 'integer', description: 'Track number, 1-based. Alternative to track' },
          track: { type: 'string', description: 'Track name. Alternative to trackIndex. Fails if several tracks share the name - add group to disambiguate' },
          group: { type: 'string', description: 'Group the track sits in, to disambiguate a duplicate name. Use "top level" for tracks outside any group' },
          deviceIndex: { type: 'integer', description: 'Device position in the chain, 1-based. Alternative to device' },
          device: { type: 'string', description: 'Device name. Alternative to deviceIndex' },
          pageIndex: { type: 'integer', description: 'Parameter page, 1-based. Alternative to page' },
          page: { type: 'string', description: 'Parameter page name, e.g. "Filter". Alternative to pageIndex' },
          allPages: { type: 'boolean', description: 'Read every page instead of just the selected one. Default false' }
        },
        required: []
      }
    },
    {
      name: 'set_device_param',
      description: 'Set one device parameter to a normalised value (0.0-1.0). The response reports the value read back afterwards and a confirmed flag - if confirmed is false the write was not observed and must not be treated as applied. Values are normalised only; the API offers no way to set a parameter from a displayed value like "4.10 kHz". Parameters live on pages of 8, so pass page to reach one that is not on the selected page.',
      inputSchema: {
        type: 'object',
        properties: {
          trackIndex: { type: 'integer', description: 'Track number, 1-based. Alternative to track' },
          track: { type: 'string', description: 'Track name. Alternative to trackIndex' },
          group: { type: 'string', description: 'Group the track sits in, to disambiguate a duplicate name. "top level" for tracks outside any group' },
          deviceIndex: { type: 'integer', description: 'Device position in the chain, 1-based. Alternative to device' },
          device: { type: 'string', description: 'Device name. Alternative to deviceIndex' },
          pageIndex: { type: 'integer', description: 'Parameter page, 1-based. Alternative to page' },
          page: { type: 'string', description: 'Parameter page name. Alternative to pageIndex' },
          paramIndex: { type: 'integer', description: 'Parameter position on the page, 1-based. Alternative to param' },
          param: { type: 'string', description: 'Parameter name, e.g. "Cutoff". Alternative to paramIndex' },
          value: { type: 'number', description: 'Normalised value, 0.0 to 1.0' }
        },
        required: ['value']
      }
    },
    {
      name: 'batch_set_device_params',
      description: 'Set several device parameters in one call. Each entry takes the same fields as set_device_param. The response reports completed, failed and unconfirmed counts separately - a write that was not observed counts as unconfirmed, not as completed-and-fine.',
      inputSchema: {
        type: 'object',
        properties: {
          params: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                trackIndex: { type: 'integer', description: 'Track number, 1-based' },
                track: { type: 'string', description: 'Track name' },
                group: { type: 'string', description: 'Group name, or "top level"' },
                deviceIndex: { type: 'integer', description: 'Device position, 1-based' },
                device: { type: 'string', description: 'Device name' },
                pageIndex: { type: 'integer', description: 'Page, 1-based' },
                page: { type: 'string', description: 'Page name' },
                paramIndex: { type: 'integer', description: 'Parameter position on the page, 1-based' },
                param: { type: 'string', description: 'Parameter name' },
                value: { type: 'number', description: 'Normalised value, 0.0 to 1.0' }
              },
              required: ['value']
            },
            description: 'Parameter writes to apply, in order'
          }
        },
        required: ['params']
      }
    },

    // MIDI Clip tools
    {
      name: 'transpose_clip',
      description: 'Transpose all notes in a clip by a number of semitones. Works on the clip currently selected in the Bitwig UI by default. Provide trackIndex/slotIndex to target a specific clip (adds brief selection delay).',
      inputSchema: {
        type: 'object',
        properties: {
          trackIndex: { type: 'integer', description: 'Track number, 1-based (optional - uses Bitwig UI selection if omitted)' },
          slotIndex: { type: 'integer', description: 'Clip slot number, 1-based (optional - uses Bitwig UI selection if omitted)' },
          semitones: { type: 'integer', description: 'Number of semitones (positive = up, negative = down)' }
        },
        required: ['semitones']
      }
    },
    {
      name: 'set_clip_length',
      description: 'Set the length of a clip. Works on the clip currently selected in the Bitwig UI by default. Provide trackIndex/slotIndex to target a specific clip (adds brief selection delay). The response reports which clip was changed, so a cursor-relative call can be checked against what you meant.',
      inputSchema: {
        type: 'object',
        properties: {
          trackIndex: { type: 'integer', description: 'Track number, 1-based (optional - uses Bitwig UI selection if omitted)' },
          slotIndex: { type: 'integer', description: 'Clip slot number, 1-based (optional - uses Bitwig UI selection if omitted)' },
          lengthInBeats: { type: 'number', description: 'Clip length in beats' }
        },
        required: ['lengthInBeats']
      }
    },

    // Batch note operations
    {
      name: 'batch_set_notes',
      description: 'Create/modify multiple MIDI notes in one call. Accepts two formats:\n' +
        '- Ultra-lean arrays: [[x, y, velocity, duration], ...] e.g., [[0, 60, 100, 0.5], [4, 64, 80, 0.25]]\n' +
        '- Object format: [{x, y, velocity?, duration?}, ...] for advanced properties\n' +
        'Format is auto-detected. Works on the clip currently selected in the Bitwig UI by default. Provide trackIndex/slotIndex to target a specific clip (adds brief selection delay).',
      inputSchema: {
        type: 'object',
        properties: {
          trackIndex: { type: 'integer', description: 'Track number, 1-based (optional - uses Bitwig UI selection if omitted)' },
          slotIndex: { type: 'integer', description: 'Clip slot number, 1-based (optional - uses Bitwig UI selection if omitted)' },
          notes: {
            type: 'array',
            description: 'Array of notes. Use [x, y, velocity, duration] arrays (lean) or {x, y, velocity?, duration?} objects',
            items: {}
          }
        },
        required: ['notes']
      }
    },
    {
      name: 'batch_move_notes',
      description: 'Move multiple MIDI notes in one call. Works on the clip currently selected in the Bitwig UI by default. Provide trackIndex/slotIndex to target a specific clip (adds brief selection delay).',
      inputSchema: {
        type: 'object',
        properties: {
          trackIndex: { type: 'integer', description: 'Track number, 1-based (optional - uses Bitwig UI selection if omitted)' },
          slotIndex: { type: 'integer', description: 'Clip slot number, 1-based (optional - uses Bitwig UI selection if omitted)' },
          moves: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                x: { type: 'integer', description: 'Current step position' },
                y: { type: 'integer', description: 'Current MIDI note number' },
                dx: { type: 'integer', description: 'Steps to move horizontally (positive = right)' },
                dy: { type: 'integer', description: 'Semitones to move vertically (positive = up)' }
              },
              required: ['x', 'y']
            },
            description: 'Array of note moves'
          }
        },
        required: ['moves']
      }
    },
    {
      name: 'batch_clear_notes',
      description: 'Remove MIDI notes from a clip. If notes array omitted or empty, clears ALL notes (replaces clear_all_notes). Works on the clip currently selected in the Bitwig UI by default. Provide trackIndex/slotIndex to target a specific clip (adds brief selection delay).',
      inputSchema: {
        type: 'object',
        properties: {
          trackIndex: { type: 'integer', description: 'Track number, 1-based (optional - uses Bitwig UI selection if omitted)' },
          slotIndex: { type: 'integer', description: 'Clip slot number, 1-based (optional - uses Bitwig UI selection if omitted)' },
          notes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                x: { type: 'integer', description: 'Step position' },
                y: { type: 'integer', description: 'MIDI note number' }
              },
              required: ['x', 'y']
            },
            description: 'Array of notes to clear (optional - clears ALL notes if omitted or empty)'
          }
        },
        required: []
      }
    },
    {
      name: 'batch_set_note_properties',
      description: 'Set properties on multiple notes in one call: velocity, duration, gain, pan, pressure, timbre, transpose, chance, muted - and nothing else. Any other property name is rejected before anything is written, rather than being silently ignored. Works on the clip currently selected in the Bitwig UI by default. Provide trackIndex/slotIndex to target a specific clip (adds brief selection delay).',
      inputSchema: {
        type: 'object',
        properties: {
          trackIndex: { type: 'integer', description: 'Track number, 1-based (optional - uses Bitwig UI selection if omitted)' },
          slotIndex: { type: 'integer', description: 'Clip slot number, 1-based (optional - uses Bitwig UI selection if omitted)' },
          notes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                x: { type: 'integer', description: 'Step position' },
                y: { type: 'integer', description: 'MIDI note number' },
                velocity: { type: 'number', description: 'Velocity (0.0 to 1.0)' },
                duration: { type: 'number', description: 'Duration in beats' },
                gain: { type: 'number', description: 'Gain (0.0 to 1.0)' },
                pan: { type: 'number', description: 'Pan (-1.0 to 1.0)' },
                pressure: { type: 'number', description: 'Pressure (0.0 to 1.0)' },
                timbre: { type: 'number', description: 'Timbre (-1.0 to 1.0)' },
                transpose: { type: 'number', description: 'Transpose in semitones' },
                chance: { type: 'number', description: 'Chance (0.0 to 1.0)' },
                muted: { type: 'boolean', description: 'Mute state' }
              },
              required: ['x', 'y']
            },
            description: 'Array of notes with properties to set'
          }
        },
        required: ['notes']
      }
    },

    // Higher-level operations
    {
      name: 'transpose_range',
      description: 'Transpose notes within a step range. Reads notes, filters by range, and moves them. Works on the clip currently selected in the Bitwig UI by default. Provide trackIndex/slotIndex to target a specific clip (adds brief selection delay).',
      inputSchema: {
        type: 'object',
        properties: {
          trackIndex: { type: 'integer', description: 'Track number, 1-based (optional - uses Bitwig UI selection if omitted)' },
          slotIndex: { type: 'integer', description: 'Clip slot number, 1-based (optional - uses Bitwig UI selection if omitted)' },
          startStep: { type: 'integer', description: 'Start step position (inclusive)' },
          endStep: { type: 'integer', description: 'End step position (inclusive)' },
          semitones: { type: 'integer', description: 'Semitones to transpose (positive = up, negative = down)' },
          pitchFilter: { type: 'integer', description: 'Optional: only transpose notes at this MIDI pitch' }
        },
        required: ['startStep', 'endStep', 'semitones']
      }
    },
    // Batch clip operations
    {
      name: 'batch_get_notes',
      description: 'Read notes from one or more clips. If clips array omitted, uses cursor clip. Returns ultra-lean format by default: [[x, y, velocity, duration], ...]. Use verbose=true for full note properties.',
      inputSchema: {
        type: 'object',
        properties: {
          trackIndex: { type: 'integer', description: 'Track number, 1-based (single clip shorthand, optional - uses Bitwig UI selection if omitted)' },
          slotIndex: { type: 'integer', description: 'Clip slot number, 1-based (single clip shorthand, optional - uses Bitwig UI selection if omitted)' },
          clips: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                trackIndex: { type: 'integer', description: 'Track number, 1-based' },
                slotIndex: { type: 'integer', description: 'Clip slot number, 1-based' }
              },
              required: ['trackIndex', 'slotIndex']
            },
            description: 'Array of clips to read notes from (optional - uses trackIndex/slotIndex or cursor clip if omitted)'
          },
          verbose: { type: 'boolean', description: 'If true, return full note properties as objects. Default: false (returns lean arrays)' }
        },
        required: []
      }
    },
    {
      name: 'get_clip_stats',
      description: 'Get statistics about a clip without reading all notes. Returns trackIndex/slotIndex identifying the clip, plus pitch classes, velocity/duration ranges, beat grid, and density. Token-efficient for orientation before detailed analysis. Works on the cursor clip by default - the reported coordinates are how you find out which clip that was.',
      inputSchema: {
        type: 'object',
        properties: {
          trackIndex: { type: 'integer', description: 'Track number, 1-based (optional - uses Bitwig UI selection if omitted)' },
          slotIndex: { type: 'integer', description: 'Clip slot number, 1-based (optional - uses Bitwig UI selection if omitted)' }
        },
        required: []
      }
    },
    {
      name: 'batch_list_clips',
      description: 'List clips WITH CONTENT from one or more tracks. If trackIndices omitted, uses cursor track. Only returns slots that have clips - empty slots are not listed. To find the first empty slot, use max(slotIndex) + 1.',
      inputSchema: {
        type: 'object',
        properties: {
          trackIndex: { type: 'integer', description: 'Track number, 1-based (single track shorthand, optional - uses Bitwig UI selection if omitted)' },
          trackIndices: {
            type: 'array',
            items: { type: 'integer' },
            description: 'Array of track numbers, 1-based (optional - uses trackIndex or cursor track if omitted)'
          }
        },
        required: []
      }
    },
    {
      name: 'batch_create_clips',
      description: `Create clips safely with two modes:\n` +
        `- Mode A (no slotIndex): Finds empty slots automatically from cursor position, within actual project scene count (not bank window of ${config.bitwig.scenes})\n` +
        `- Mode B (with slotIndex): Creates at specific slots, fails if occupied unless overwrite=true\n` +
        `Returns created slot positions for subsequent note operations. Uses the Bitwig UI selection for cursor track if trackIndex omitted.`,
      inputSchema: {
        type: 'object',
        properties: {
          clips: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                trackIndex: { type: 'integer', description: 'Track number, 1-based (optional - uses Bitwig UI selection if omitted)' },
                slotIndex: { type: 'integer', description: 'Slot number, 1-based (optional - finds empty slot within scene count if omitted)' },
                lengthInBeats: { type: 'number', description: 'Clip length in beats (default: 4)' },
                name: { type: 'string', description: 'Clip name (optional)' }
              }
            },
            description: 'Array of clips to create. Omit slotIndex to auto-find empty slots. Optionally set clip name.'
          },
          overwrite: { type: 'boolean', description: 'If true, replace existing clips. Default: false (fail if slot has content)' }
        }
      }
    },
    {
      name: 'batch_delete_clips',
      description: 'Delete multiple clips in one call. If clips array is empty or omitted, deletes clip at the Bitwig UI selection.',
      inputSchema: {
        type: 'object',
        properties: {
          clips: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                trackIndex: { type: 'integer', description: 'Track number, 1-based (optional - uses Bitwig UI selection if omitted)' },
                slotIndex: { type: 'integer', description: 'Clip slot number, 1-based (optional - uses Bitwig UI selection if omitted)' }
              }
            },
            description: 'Array of clips to delete. If empty/omitted, deletes at Bitwig UI selection.'
          }
        }
      }
    },

    // Generative tools
    {
      name: 'batch_create_euclid_pattern',
      description: 'Create Euclidean rhythm patterns across multiple tracks and clips in one call. ' +
        'Reduces round-trips when creating drum patterns across separate tracks. ' +
        'If slotIndex omitted, creates new clips safely. If slotIndex provided, updates existing clip (clears only pitches being patterned).',
      inputSchema: {
        type: 'object',
        properties: {
          tracks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                trackIndex: { type: 'integer', description: 'Track number, 1-based' },
                clips: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      slotIndex: { type: 'integer', description: 'Clip slot, 1-based (optional - creates new clip if omitted)' },
                      lengthBeats: { type: 'number', description: 'Clip length in beats (default: 4)' },
                      name: { type: 'string', description: 'Clip name (optional, for new clips)' },
                      patterns: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            hits: { type: 'integer', description: 'Number of hits to distribute' },
                            steps: { type: 'integer', description: 'Total steps (16 = 1 bar at 1/16th)' },
                            pitch: { type: 'integer', description: 'MIDI note number' },
                            velocity: { type: 'integer', description: 'Note velocity 0-127 (default: 100)' },
                            rotate: { type: 'integer', description: 'Rotate pattern by N steps (default: 0)' },
                            duration: { type: 'number', description: 'Note duration in beats (default: auto)' }
                          },
                          required: ['hits', 'steps', 'pitch']
                        },
                        description: 'Euclidean patterns for this clip'
                      }
                    },
                    required: ['patterns']
                  },
                  description: 'Clips to create/update on this track'
                }
              },
              required: ['trackIndex', 'clips']
            },
            description: 'Array of tracks with their clips and patterns'
          }
        },
        required: ['tracks']
      }
    },

    // Batch track operations
    {
      name: 'batch_create_tracks',
      description: 'Create multiple tracks in one call. Returns createdIndices (1-based) and a created array reporting each track\'s final name. A requested name is applied in a second step and read back: if nameConfirmed is false the track exists but is not named as asked, and the call reports success: false rather than hiding it.',
      inputSchema: {
        type: 'object',
        properties: {
          tracks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                type: {
                  type: 'string',
                  enum: ['instrument', 'audio', 'effect'],
                  description: 'Type of track to create'
                },
                name: { type: 'string', description: 'Optional track name' },
                position: { type: 'integer', description: 'Position to insert, 1-based (-1 for end)' }
              },
              required: ['type']
            },
            description: 'Array of tracks to create'
          }
        },
        required: ['tracks']
      }
    },
    {
      name: 'batch_set_track_properties',
      description: 'Set properties on multiple tracks in one call: name, volume, pan, mute, solo, arm. Write responses are not evidence - read back with list_tracks to confirm a value actually changed.',
      inputSchema: {
        type: 'object',
        properties: {
          tracks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                trackIndex: { type: 'integer', description: 'Track number, 1-based. Alternative to track' },
                track: { type: 'string', description: 'Track name. Alternative to trackIndex. Fails if several tracks share the name - add group to disambiguate. Giving both trackIndex and track checks them against each other and errors if they disagree' },
                group: { type: 'string', description: 'Group the track sits in, to disambiguate a duplicate name. Use "top level" for tracks outside any group' },
                name: { type: 'string', description: 'New track name' },
                volume: { type: 'number', description: 'Volume (0.0 to 1.0). 0.7937 is unity / 0 dB' },
                pan: { type: 'number', description: 'Pan (0.0 to 1.0), 0.5 is centre. Note the scale: track pan is 0-1, note pan is -1 to 1' },
                mute: { type: 'boolean', description: 'Mute state' },
                solo: { type: 'boolean', description: 'Solo state. Additive - soloing a track does not clear other solos' },
                arm: { type: 'boolean', description: 'Record arm state' }
              },
              required: ['index']
            },
            description: 'Array of tracks with properties to set'
          }
        },
        required: ['tracks']
      }
    },
    {
      name: 'batch_delete_tracks',
      description: 'Delete multiple tracks in one call, by index or by name. Deletes in reverse index order so each removal cannot shift the position of one still to come. Addressing by name is safer: every name is resolved against a single snapshot BEFORE anything is deleted, and an ambiguous or unknown name aborts the whole call with nothing removed. The response reports which tracks were targeted.',
      inputSchema: {
        type: 'object',
        properties: {
          trackIndices: {
            type: 'array',
            items: { type: 'integer' },
            description: 'Array of track numbers, 1-based. Alternative to tracks'
          },
          tracks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                trackIndex: { type: 'integer', description: 'Track number, 1-based' },
                track: { type: 'string', description: 'Track name' },
                group: { type: 'string', description: 'Group the track sits in, or "top level"' }
              }
            },
            description: 'Tracks to delete, addressed by name or index. Alternative to trackIndices'
          }
        },
        required: []
      }
    }
  ];
}
