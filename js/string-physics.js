/**
 * String physics (multi-harmonic damped standing waves) and visual effects
 * (pluck shockwave rings, sparkle particles, fingertip comet trails,
 * ambient floating light motes, and status toast state).
 */

import {
  lengthToMidiFloat,
  quantizeMidi,
  midiToNoteName,
  midiToColor,
  midiToFreq,
} from './music.js';

let nextStringId = 1;

export class AirStringModel {
  constructor({ x1, y1, x2, y2, scaleKey = 'chromatic', forcedMidi = null }) {
    this.id = nextStringId++;
    this.x1 = x1;
    this.y1 = y1;
    this.x2 = x2;
    this.y2 = y2;

    this.scaleKey = scaleKey;
    this.normLength = Math.hypot(x2 - x1, y2 - y1);

    const floatMidi = forcedMidi !== null ? forcedMidi : lengthToMidiFloat(this.normLength);
    this.liveMidi = floatMidi;
    this.midi = forcedMidi !== null ? forcedMidi : quantizeMidi(floatMidi, scaleKey);
    this.noteName = midiToNoteName(this.midi);
    this.color = midiToColor(this.liveMidi);

    // Standing-wave vibration state (4 harmonic modes for lifelike string shimmer)
    this.modes = [
      { n: 1, amp: 0, phase: 0, damp: 2.0 },
      { n: 2, amp: 0, phase: 0, damp: 3.1 },
      { n: 3, amp: 0, phase: 0, damp: 4.5 },
      { n: 4, amp: 0, phase: 0, damp: 6.2 },
    ];
    this.energy = 0; // 0..1 overall visual excitation
    this.pluckU = 0.5; // normalized position along string (0..1)
    this.pluckDir = 1; // +1 or -1 normal direction

    this.createdAt = performance.now();
    this.lastPluckedAt = 0;
    this.editingEnd = null; // null | 'p1' | 'p2'
    this.markedForDelete = false;
  }

  /**
   * Recompute endpoints & pitch while stretching/bending.
   * When continuous=true (during active pitch bend), liveMidi tracks smooth float pitch.
   */
  updateGeometry(x1, y1, x2, y2, { scaleKey = this.scaleKey, continuous = false } = {}) {
    this.x1 = x1;
    this.y1 = y1;
    this.x2 = x2;
    this.y2 = y2;
    this.scaleKey = scaleKey;
    this.normLength = Math.hypot(x2 - x1, y2 - y1);

    const floatMidi = lengthToMidiFloat(this.normLength);
    const quantized = quantizeMidi(floatMidi, scaleKey);

    this.liveMidi = continuous ? floatMidi : quantized;
    this.midi = quantized;
    this.noteName = midiToNoteName(continuous ? Math.round(floatMidi) : quantized);
    this.color = midiToColor(this.liveMidi);
  }

  /**
   * Ensure p1 is the leftmost endpoint (when not actively dragging) so note labels
   * always sit cleanly above the left anchor, matching the reel.
   */
  normalizeOrder() {
    if (this.x2 < this.x1) {
      const tx = this.x1;
      const ty = this.y1;
      this.x1 = this.x2;
      this.y1 = this.y2;
      this.x2 = tx;
      this.y2 = ty;
    }
  }

  /**
   * Excite standing-wave harmonics when a fingertip crosses the string.
   * @param {number} u - normalized intersection coordinate [0..1]
   * @param {number} velocity - normalized pluck strength [0.15..1]
   * @param {number} direction - +1 or -1 perpendicular sign
   */
  excite(u, velocity, direction = 1) {
    this.pluckU = Math.max(0.08, Math.min(0.92, u));
    this.pluckDir = direction >= 0 ? 1 : -1;
    this.lastPluckedAt = performance.now();

    const maxDisp = 11 + velocity * 26;
    for (const mode of this.modes) {
      // Plucked string Fourier weights: proportional to sin(n * pi * u) / n^1.35
      const modalWeight = Math.sin(mode.n * Math.PI * this.pluckU) / Math.pow(mode.n, 1.35);
      const impulse = maxDisp * modalWeight * this.pluckDir;
      mode.amp = Math.max(-42, Math.min(42, mode.amp * 0.35 + impulse));
      mode.phase = 0;
    }
    this.energy = Math.min(1.0, Math.max(this.energy * 0.5, 0.38 + velocity * 0.68));
  }

  step(dtSec) {
    if (this.energy < 0.0008) {
      this.energy = 0;
      for (const m of this.modes) m.amp = 0;
      return;
    }

    // Visual wave angular speed scales gently with pitch so high strings shimmer faster
    const freq = midiToFreq(this.liveMidi);
    const visualBaseOmega = 26 + Math.min(34, Math.log2(Math.max(110, freq) / 110) * 11);

    let maxAmp = 0;
    for (const mode of this.modes) {
      mode.phase += dtSec * visualBaseOmega * mode.n;
      mode.amp *= Math.exp(-mode.damp * dtSec);
      if (Math.abs(mode.amp) < 0.04) mode.amp = 0;
      maxAmp = Math.max(maxAmp, Math.abs(mode.amp));
    }

    this.energy *= Math.exp(-1.75 * dtSec);
    if (maxAmp < 0.05 && this.energy < 0.01) {
      this.energy = 0;
    }
  }

  /**
   * Evaluate transverse displacement (in CSS pixels) at normalized position t in [0..1].
   */
  displacementAt(t) {
    if (this.energy <= 0) return 0;
    let y = 0;
    for (const mode of this.modes) {
      if (mode.amp === 0) continue;
      y += mode.amp * Math.sin(mode.n * Math.PI * t) * Math.cos(mode.phase);
    }
    return y;
  }

  /**
   * Envelope displacement (upper/lower ghost standing wave arcs visible on loud plucks).
   */
  envelopeAt(t) {
    if (this.energy <= 0.04) return 0;
    const m1 = this.modes[0];
    const m2 = this.modes[1];
    return (
      Math.abs(m1.amp) * Math.sin(Math.PI * t) * 0.92 +
      Math.abs(m2.amp) * Math.abs(Math.sin(2 * Math.PI * t)) * 0.45
    );
  }
}

export class VisualFXSystem {
  constructor() {
    this.shockwaves = [];
    this.particles = [];
    this.trails = new Map(); // key -> Array<{ x, y, t, color, hue }>
    this.bokeh = [];
    this.toast = { text: '', alpha: 0, targetAlpha: 0, expiresAt: 0 };
    this._initBokeh();
  }

  _initBokeh() {
    // Soft ambient drifting light orbs along the bottom margin (matches the reel's subtle glow)
    const hues = [194, 210, 240, 278, 305];
    for (let i = 0; i < 18; i++) {
      this.bokeh.push({
        x: Math.random(),
        y: 0.88 + Math.random() * 0.14,
        r: 1.8 + Math.random() * 4.5,
        vx: (Math.random() - 0.5) * 0.008,
        vy: -(0.004 + Math.random() * 0.01),
        hue: hues[i % hues.length],
        phase: Math.random() * Math.PI * 2,
        baseAlpha: 0.14 + Math.random() * 0.28,
      });
    }
  }

  showToast(text, durationMs = 2400) {
    this.toast.text = text;
    this.toast.targetAlpha = 1;
    this.toast.expiresAt = performance.now() + durationMs;
  }

  spawnPluckBurst(x, y, hue, velocity = 0.7) {
    // Delicate translucent shockwave rings matching the reel's subtle ripple
    this.shockwaves.push({
      x,
      y,
      radius: 5,
      maxRadius: 44 + velocity * 42,
      alpha: 0.34 + velocity * 0.24,
      hue,
      lineWidth: 1.0 + velocity * 0.65,
    });
    this.shockwaves.push({
      x,
      y,
      radius: 2,
      maxRadius: 24 + velocity * 24,
      alpha: 0.24 + velocity * 0.18,
      hue: (hue + 18) % 360,
      lineWidth: 0.85,
    });

    // Fine luminous starlight sparks
    const count = Math.round(7 + velocity * 11);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 30 + Math.random() * (110 + velocity * 130);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 14,
        size: 0.9 + Math.random() * 1.7,
        hue: (hue + (Math.random() - 0.5) * 28 + 360) % 360,
        life: 0,
        maxLife: 0.42 + Math.random() * 0.48,
      });
    }
  }

  spawnAnchorSparkles(x, y, hue, count = 8) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 22 + Math.random() * 82;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 1.1 + Math.random() * 2.0,
        hue,
        life: 0,
        maxLife: 0.35 + Math.random() * 0.4,
      });
    }
  }

  spawnDissolveBurst(x1, y1, x2, y2, hue) {
    const steps = 18;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = x1 + (x2 - x1) * t;
      const py = y1 + (y2 - y1) * t;
      const angle = Math.random() * Math.PI * 2;
      const speed = 25 + Math.random() * 95;
      this.particles.push({
        x: px,
        y: py,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 14,
        size: 1.3 + Math.random() * 2.4,
        hue,
        life: 0,
        maxLife: 0.5 + Math.random() * 0.45,
      });
    }
  }

  pushTrailPoint(key, x, y, color, hue, nowMs) {
    let list = this.trails.get(key);
    if (!list) {
      list = [];
      this.trails.set(key, list);
    }
    const last = list[list.length - 1];
    // Always append so stationary trails smoothly shrink away by timestamp
    if (!last || Math.hypot(x - last.x, y - last.y) > 0.8 || nowMs - last.t > 24) {
      list.push({ x, y, t: nowMs, color, hue });
      if (list.length > 16) list.shift();
    }
  }

  step(dtSec, nowMs) {
    // Shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.radius += (sw.maxRadius - sw.radius) * Math.min(1, dtSec * 6.8);
      sw.alpha *= Math.exp(-3.9 * dtSec);
      if (sw.alpha < 0.015 || sw.radius >= sw.maxRadius * 0.99) {
        this.shockwaves.splice(i, 1);
      }
    }

    // Particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dtSec;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vx *= Math.exp(-3.2 * dtSec);
      p.vy *= Math.exp(-3.2 * dtSec);
      p.vy += 26 * dtSec; // whisper of gravity
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
    }

    // Trim expired comet trail points (240ms ribbon lifetime)
    const trailCutoff = nowMs - 240;
    for (const [key, list] of this.trails.entries()) {
      while (list.length > 0 && list[0].t < trailCutoff) {
        list.shift();
      }
      if (list.length === 0) {
        this.trails.delete(key);
      }
    }

    // Ambient bottom bokeh drift
    for (const b of this.bokeh) {
      b.x += b.vx * dtSec;
      b.y += b.vy * dtSec;
      b.phase += dtSec * 1.4;
      if (b.y < 0.84) {
        b.y = 1.03;
        b.x = Math.random();
      }
      if (b.x < -0.02) b.x = 1.02;
      if (b.x > 1.02) b.x = -0.02;
    }

    // Status toast alpha envelope
    if (nowMs > this.toast.expiresAt) {
      this.toast.targetAlpha = 0;
    }
    const speed = this.toast.targetAlpha > this.toast.alpha ? 9.5 : 3.2;
    this.toast.alpha += (this.toast.targetAlpha - this.toast.alpha) * Math.min(1, dtSec * speed);
    if (this.toast.alpha < 0.005) this.toast.alpha = 0;
  }
}
