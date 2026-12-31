/**
 * Musical math, length-to-pitch mapping, scale quantization, pitch colors,
 * and the 8-string layout preset inspired by the Air String reel.
 */

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const SCALES = {
  chromatic: {
    label: 'Chromatic',
    intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  },
  eMajor: {
    label: 'E Major / C# Minor (Reel)',
    intervals: [1, 3, 4, 6, 8, 9, 11], // C#, D#, E, F#, G#, A, B
  },
  cMajor: {
    label: 'C Major',
    intervals: [0, 2, 4, 5, 7, 9, 11],
  },
  pentatonic: {
    label: 'Pentatonic',
    intervals: [0, 2, 4, 7, 9],
  },
};

export const MIDI_MIN = 48; // C3
export const MIDI_MAX = 91; // G6

/** Minimum normalized string length before a string is considered collapsed/removed. */
export const MIN_STRING_NORM_LEN = 0.052;
/** Shortest playable length mapped to top pitch. */
export const PLAYABLE_MIN_LEN = 0.068;

/**
 * Convert normalized string length (relative to reference viewport width) to continuous MIDI note.
 * Shorter strings -> higher pitch, longer strings -> lower pitch, following a logarithmic curve
 * tuned so hand spans from ~9% to ~38% of screen width cover E6 down to C#5 (matching the reel)
 * while full arm spans extend down into octave 3/4.
 */
export function lengthToMidiFloat(normLength) {
  const clamped = Math.max(0.05, Math.min(1.15, normLength));
  // Tuned ergonomic log curve matching the reel's exact proportions:
  // L=0.095 -> E6 (88), L=0.11 -> D#6 (87), L=0.14 -> C#6 (85),
  // L=0.20 -> A5 (81), L=0.225 -> G#5 (80), L=0.305 -> E5 (76),
  // L=0.33 -> D#5 (75), L=0.38 -> C#5 (73), L=0.68 -> E4 (64), L=0.88 -> C4 (60)
  const raw = 88.0 - 13.8 * Math.log2((clamped + 0.16) / 0.255);
  return Math.max(MIDI_MIN, Math.min(MIDI_MAX, raw));
}

/**
 * Inverse of lengthToMidiFloat: normalized length needed for an exact MIDI note.
 */
export function midiToNormLength(midi) {
  return 0.255 * Math.pow(2, (88.0 - midi) / 13.8) - 0.16;
}

/**
 * Quantize a continuous MIDI float to the nearest note in the selected scale.
 */
export function quantizeMidi(midiFloat, scaleKey = 'chromatic') {
  const scale = SCALES[scaleKey] || SCALES.chromatic;
  if (scaleKey === 'chromatic') {
    return Math.max(MIDI_MIN, Math.min(MIDI_MAX, Math.round(midiFloat)));
  }

  let bestMidi = Math.round(midiFloat);
  let bestDist = Infinity;
  const base = Math.floor(midiFloat) - 3;
  for (let m = base; m <= base + 7; m++) {
    if (m < MIDI_MIN || m > MIDI_MAX) continue;
    const pc = ((m % 12) + 12) % 12;
    if (!scale.intervals.includes(pc)) continue;
    const dist = Math.abs(m - midiFloat);
    if (dist < bestDist) {
      bestDist = dist;
      bestMidi = m;
    }
  }
  return bestMidi;
}

/**
 * MIDI note number to frequency in Hz (A4 = 440 Hz).
 */
export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Format MIDI integer (or float rounded) as display note name, e.g. "D#6", "G#5", "E5".
 */
export function midiToNoteName(midi) {
  const rounded = Math.round(midi);
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${name}${octave}`;
}

/**
 * Map MIDI pitch to luminous neon string color palette (matching the reel's
 * cyan-ice high strings -> periwinkle mid -> violet/orchid lower strings -> warm rose bass).
 */
export function midiToColor(midi) {
  // High notes (E6 = 88) -> hue ~192 (ice cyan)
  // Mid-high (A5 = 81)   -> hue ~236 (periwinkle blue)
  // Mid (E5 = 76)        -> hue ~276 (radiant violet)
  // Mid-low (C#5 = 73)   -> hue ~296 (orchid magenta)
  // Bass (C4 = 60)       -> hue ~342 (warm rose-coral)
  const t = Math.max(0, Math.min(1, (89 - midi) / 31));
  const hue = 190 + t * 152; // 190 (cyan) -> 342 (rose)
  const sat = 94 - t * 6;
  const light = 72 + (1 - t) * 4;

  return {
    hue,
    sat,
    light,
    glow: `hsl(${hue.toFixed(1)}, ${sat.toFixed(1)}%, ${light.toFixed(1)}%)`,
    glowStrong: `hsla(${hue.toFixed(1)}, 100%, 76%, 0.92)`,
    glowSoft: `hsla(${hue.toFixed(1)}, 96%, 66%, 0.34)`,
    glowHalo: `hsla(${hue.toFixed(1)}, 98%, 72%, 0.16)`,
    core: '#ffffff',
  };
}

/**
 * Five-fingertip signature colors matching the reel:
 * Thumb (amber-orange), Index (rose-pink), Middle (violet), Ring (ice-cyan), Pinky (pearl-mint).
 */
export const FINGERTIP_PALETTE = [
  { landmark: 4,  name: 'thumb',  hue: 28,  color: '#ff9d42', glow: 'rgba(255, 152, 62, 0.85)' },
  { landmark: 8,  name: 'index',  hue: 342, color: '#ff4f82', glow: 'rgba(255, 79, 130, 0.85)' },
  { landmark: 12, name: 'middle', hue: 282, color: '#c872ff', glow: 'rgba(200, 114, 255, 0.85)' },
  { landmark: 16, name: 'ring',   hue: 194, color: '#78e6ff', glow: 'rgba(120, 230, 255, 0.85)' },
  { landmark: 20, name: 'pinky',  hue: 156, color: '#e6faee', glow: 'rgba(230, 250, 238, 0.82)' },
];

/**
 * The exact 8-string layout played in the reel (E6, D#6, C#6, A5 on the left;
 * E5, D#5, C#5, G#5 on the right — an E major / C# minor celestial piano layout).
 * Coordinates are normalized [0..1] in stage space.
 */
export function getReelPresetStrings() {
  const leftSpecs = [
    { midi: 88, x1: 0.24, y: 0.24, tilt: -0.015 }, // E6
    { midi: 87, x1: 0.21, y: 0.35, tilt: -0.008 }, // D#6
    { midi: 85, x1: 0.18, y: 0.495, tilt: -0.018 }, // C#6
    { midi: 81, x1: 0.17, y: 0.67, tilt: -0.025 }, // A5
  ];
  const rightSpecs = [
    { midi: 76, x1: 0.54, y: 0.215, tilt: 0.002 }, // E5
    { midi: 75, x1: 0.545, y: 0.34, tilt: 0.005 }, // D#5
    { midi: 73, x1: 0.545, y: 0.46, tilt: 0.007 }, // C#5
    { midi: 80, x1: 0.53, y: 0.635, tilt: -0.002 }, // G#5
  ];

  const makeEntry = (spec) => {
    const len = midiToNormLength(spec.midi);
    return {
      x1: spec.x1,
      y1: spec.y,
      x2: Math.min(0.95, spec.x1 + len),
      y2: spec.y + spec.tilt,
      midi: spec.midi,
    };
  };

  return [...leftSpecs.map(makeEntry), ...rightSpecs.map(makeEntry)];
}
