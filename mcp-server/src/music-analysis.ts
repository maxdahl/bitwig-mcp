/**
 * Music analysis using Tonal.js
 * Provides chord detection, scale suggestion, and key estimation
 */

import { Chord, Scale, Note, Interval } from 'tonal';

/**
 * Notes whose onsets lie within this many beats of each other are treated as
 * one chord. 0.02 beats is ~10ms at 120 BPM: enough to absorb float noise,
 * well under a 1/64th note (0.0625 beats), so distinct notes never merge.
 * Live-played chords can spread wider than this and will come back as
 * separate entries - pass a larger tolerance for humanized material.
 */
export const DEFAULT_CHORD_TOLERANCE = 0.02;

interface ChordInfo {
  beat: number;         // real onset of the first note in the group
  midiNotes: number[];
  noteNames: string[];
  chord: string | null;
  type: string | null;
}

export interface MusicAnalysis {
  chords: ChordInfo[];
  suggestedScales: string[];
  suggestedKey: string | null;
  rootNote: string | null;
}

/**
 * Convert MIDI note number to note name (e.g., 60 -> "C4")
 */
function midiToNoteName(midi: number): string {
  return Note.fromMidi(midi) || `${midi}`;
}

/**
 * Convert MIDI note number to pitch class name (e.g., 60 -> "C")
 */
function midiToPitchClass(midi: number): string {
  const noteName = Note.fromMidi(midi);
  return noteName ? Note.pitchClass(noteName) : '';
}

/**
 * Detect chord from a set of MIDI notes
 */
function detectChord(midiNotes: number[]): { chord: string | null; type: string | null } {
  if (midiNotes.length < 2) {
    return { chord: null, type: null };
  }

  // Get pitch classes (note names without octave)
  const pitchClasses = midiNotes
    .map(midiToPitchClass)
    .filter(pc => pc !== '');

  if (pitchClasses.length < 2) {
    return { chord: null, type: null };
  }

  // Try to detect chord
  const detected = Chord.detect(pitchClasses);

  if (detected.length > 0) {
    const chordName = detected[0];
    // Parse chord name to get root and type
    const parsed = Chord.get(chordName);
    return {
      chord: chordName,
      type: parsed.type || parsed.quality || null
    };
  }

  return { chord: null, type: null };
}

/**
 * Group notes that start at the same time and detect chords.
 *
 * Notes count as simultaneous when their onsets are within `tolerance` beats
 * of the group's first onset. The reported `beat` is the real onset of that
 * first note, never a rounded or truncated one.
 */
function analyzeChords(
  notes: Array<{ x: number; y: number }>,
  tolerance: number = DEFAULT_CHORD_TOLERANCE
): ChordInfo[] {
  if (notes.length === 0) {
    return [];
  }

  // Group by onset: a new group starts as soon as a note falls outside the
  // tolerance window of the current group's onset
  const groups: Array<{ beat: number; midiNotes: number[] }> = [];

  for (const note of [...notes].sort((a, b) => a.x - b.x)) {
    const current = groups[groups.length - 1];
    if (current && note.x - current.beat <= tolerance) {
      current.midiNotes.push(note.y);
    } else {
      groups.push({ beat: note.x, midiNotes: [note.y] });
    }
  }

  return groups.map(({ beat, midiNotes }) => {
    // Remove duplicates and sort
    const uniqueNotes = [...new Set(midiNotes)].sort((a, b) => a - b);
    const noteNames = uniqueNotes.map(midiToNoteName);
    const { chord, type } = detectChord(uniqueNotes);

    return {
      beat,
      midiNotes: uniqueNotes,
      noteNames,
      chord,
      type
    };
  });
}

/**
 * Convert pitch class number to chroma (0-11)
 */
function noteToChroma(noteName: string): number {
  const chroma = Note.chroma(noteName);
  return chroma !== undefined ? chroma : -1;
}

/**
 * Suggest scales that contain all given pitch classes
 */
function suggestScales(pitchClasses: number[]): string[] {
  if (pitchClasses.length === 0) {
    return [];
  }

  // Convert pitch classes to a Set for fast lookup
  const pitchClassSet = new Set(pitchClasses);

  const suggestions: Array<{ scale: string; coverage: number }> = [];

  // Check common scales for each possible root
  const roots = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const scaleTypes = ['major', 'minor', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'locrian', 'harmonic minor', 'melodic minor'];

  for (const root of roots) {
    for (const scaleType of scaleTypes) {
      const scale = Scale.get(`${root} ${scaleType}`);
      if (scale.notes.length === 0) continue;

      // Convert scale notes to pitch classes (0-11)
      const scaleChromaSet = new Set(scale.notes.map(n => noteToChroma(n)).filter(c => c >= 0));

      // Check if all our pitch classes are in this scale
      const allMatch = pitchClasses.every(pc => scaleChromaSet.has(pc));

      if (allMatch) {
        // Coverage = how much of the scale we use
        const coverage = pitchClasses.length / scale.notes.length;
        suggestions.push({
          scale: `${root} ${scaleType}`,
          coverage
        });
      }
    }
  }

  // Sort by coverage (prefer scales where we use more of the notes)
  suggestions.sort((a, b) => b.coverage - a.coverage);

  // Return top 5 suggestions
  return suggestions.slice(0, 5).map(s => s.scale);
}

/**
 * Estimate the most likely key based on pitch classes
 */
function estimateKey(pitchClasses: number[]): string | null {
  if (pitchClasses.length < 3) {
    return null;
  }

  const scales = suggestScales(pitchClasses);

  // Prefer major and minor keys
  const majorOrMinor = scales.find(s => s.endsWith('major') || s.endsWith('minor'));

  return majorOrMinor || scales[0] || null;
}

/**
 * Get the most likely root note from pitch classes
 */
function findRootNote(pitchClasses: number[]): string | null {
  if (pitchClasses.length === 0) {
    return null;
  }

  const key = estimateKey(pitchClasses);
  if (key) {
    // Extract root from key name
    const parts = key.split(' ');
    return parts[0] || null;
  }

  // Fallback: use the first pitch class
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  return names[pitchClasses[0]] || null;
}

/**
 * Full music analysis of notes
 */
export function analyzeMusic(
  notes: Array<{ x: number; y: number }>,
  pitchClasses: number[],
  chordTolerance: number = DEFAULT_CHORD_TOLERANCE
): MusicAnalysis {
  const chords = analyzeChords(notes, chordTolerance);
  const suggestedScales = suggestScales(pitchClasses);
  const suggestedKey = estimateKey(pitchClasses);
  const rootNote = findRootNote(pitchClasses);

  return {
    chords,
    suggestedScales,
    suggestedKey,
    rootNote
  };
}
