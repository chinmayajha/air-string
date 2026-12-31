/**
 * Web Audio Engine for Air String
 *
 * Default voice ("piano"): Real Salamander Grand Piano recordings (CC-BY 3.0)
 * multi-sampled every minor third from C3 to C7, played through the Web Audio API
 * with:
 *   - Velocity-sensitive gain & brightness (dynamic lowpass)
 *   - Real-time continuous pitch bending while a note is ringing (stretch a string -> note bends)
 *   - Stereo panning mapped to the string's horizontal position
 *   - Procedural concert hall convolution reverb + master dynamics compressor
 *
 * Additional switchable voices: "harp" (warm physical plucked string) and "celesta" (ethereal glass).
 */

import { midiToFreq } from './music.js';

const PIANO_SAMPLES = [
  { midi: 48, file: 'C3.mp3' },
  { midi: 51, file: 'Ds3.mp3' },
  { midi: 54, file: 'Fs3.mp3' },
  { midi: 57, file: 'A3.mp3' },
  { midi: 60, file: 'C4.mp3' },
  { midi: 63, file: 'Ds4.mp3' },
  { midi: 66, file: 'Fs4.mp3' },
  { midi: 69, file: 'A4.mp3' },
  { midi: 72, file: 'C5.mp3' },
  { midi: 75, file: 'Ds5.mp3' },
  { midi: 78, file: 'Fs5.mp3' },
  { midi: 81, file: 'A5.mp3' },
  { midi: 84, file: 'C6.mp3' },
  { midi: 87, file: 'Ds6.mp3' },
  { midi: 90, file: 'Fs6.mp3' },
  { midi: 93, file: 'A6.mp3' },
  { midi: 96, file: 'C7.mp3' },
];

export class AirAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.compressor = null;
    this.dryGain = null;
    this.wetGain = null;
    this.convolver = null;

    this.sampleBuffers = new Map(); // sampleMidi -> AudioBuffer
    this.loadedCount = 0;
    this.totalSamples = PIANO_SAMPLES.length;
    this.loadingPromise = null;

    // Active ringing voices keyed by stringId (array per string for polyphony, latest bends too)
    this.activeVoices = new Map();
    this.muted = false;
    this.instrument = 'piano'; // 'piano' | 'harp' | 'celesta'
    this.reverbMix = 0.34;
  }

  async init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.18;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.92;

      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 1 - this.reverbMix * 0.4;

      this.wetGain = this.ctx.createGain();
      this.wetGain.gain.value = this.reverbMix;

      this.convolver = this.ctx.createConvolver();
      this.convolver.buffer = this._buildHallImpulse(2.6, 2.3);

      // Gentle warm damping on reverb return
      const reverbFilter = this.ctx.createBiquadFilter();
      reverbFilter.type = 'lowpass';
      reverbFilter.frequency.value = 4600;

      this.dryGain.connect(this.compressor);
      this.convolver.connect(reverbFilter);
      reverbFilter.connect(this.wetGain);
      this.wetGain.connect(this.compressor);

      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    if (!this.loadingPromise) {
      this.loadingPromise = this._loadAllPianoSamples();
    }
    return this.loadingPromise;
  }

  async resume() {
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.92, this.ctx.currentTime, 0.02);
    }
  }

  setInstrument(name) {
    if (name === 'piano' || name === 'harp' || name === 'celesta') {
      this.instrument = name;
    }
  }

  getSampleProgress() {
    return {
      loaded: this.loadedCount,
      total: this.totalSamples,
      ready: this.loadedCount === this.totalSamples,
    };
  }

  async _loadAllPianoSamples() {
    const baseUrl = new URL('../assets/piano/', import.meta.url);
    await Promise.all(
      PIANO_SAMPLES.map(async ({ midi, file }) => {
        try {
          const res = await fetch(new URL(file, baseUrl));
          if (!res.ok) return;
          const arrayBuf = await res.arrayBuffer();
          const audioBuf = await this.ctx.decodeAudioData(arrayBuf);
          this.sampleBuffers.set(midi, audioBuf);
          this.loadedCount++;
        } catch (_) {
          // Fallback synth will cover any missing sample cleanly
        }
      }),
    );
  }

  /**
   * Generate a smooth stereo concert-hall impulse response for natural piano resonance.
   */
  _buildHallImpulse(durationSec, decay) {
    const rate = this.ctx.sampleRate;
    const length = Math.floor(rate * durationSec);
    const impulse = this.ctx.createBuffer(2, length, rate);

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        // Soft early attack + exponential tail
        const env = Math.min(1, i / (rate * 0.015)) * Math.pow(1 - t, decay);
        const white = Math.random() * 2 - 1;
        // Progressive high-frequency absorption
        lp = lp * 0.35 + white * 0.65;
        data[i] = lp * env * 0.42;
      }
    }
    return impulse;
  }

  _findNearestPianoSample(targetMidi) {
    let bestMidi = null;
    let bestDist = Infinity;
    for (const sampleMidi of this.sampleBuffers.keys()) {
      const dist = Math.abs(sampleMidi - targetMidi);
      if (dist < bestDist) {
        bestDist = dist;
        bestMidi = sampleMidi;
      }
    }
    if (bestMidi === null) return null;
    return { sampleMidi: bestMidi, buffer: this.sampleBuffers.get(bestMidi) };
  }

  /**
   * Pluck a string and play its note.
   * @param {object} opts
   * @param {string|number} opts.stringId - Unique ID of the string (enables live pitch bending)
   * @param {number} opts.midi - Continuous or quantized MIDI note
   * @param {number} opts.velocity - 0.12 .. 1.0 (derived from fingertip crossing speed)
   * @param {number} [opts.pan=0] - -0.65 .. +0.65 stereo pan from screen X
   */
  pluck({ stringId, midi, velocity = 0.72, pan = 0 }) {
    if (!this.ctx || this.muted) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    const vel = Math.max(0.12, Math.min(1.0, velocity));
    const clampedPan = Math.max(-0.7, Math.min(0.7, pan));

    let voice = null;
    if (this.instrument === 'piano') {
      const nearest = this._findNearestPianoSample(midi);
      if (nearest) {
        voice = this._playPianoSampleVoice(nearest, midi, vel, clampedPan);
      } else {
        voice = this._playSynthPianoVoice(midi, vel, clampedPan);
      }
    } else if (this.instrument === 'harp') {
      voice = this._playPluckedHarpVoice(midi, vel, clampedPan);
    } else {
      voice = this._playCelestaVoice(midi, vel, clampedPan);
    }

    if (voice && stringId !== undefined && stringId !== null) {
      let list = this.activeVoices.get(stringId);
      if (!list) {
        list = [];
        this.activeVoices.set(stringId, list);
      }
      // Keep at most 4 overlapping voices per string for clean headroom
      while (list.length >= 4) {
        const oldest = list.shift();
        oldest?.fadeOut(0.08);
      }
      list.push(voice);

      voice.onEnded = () => {
        const arr = this.activeVoices.get(stringId);
        if (!arr) return;
        const idx = arr.indexOf(voice);
        if (idx !== -1) arr.splice(idx, 1);
        if (arr.length === 0) this.activeVoices.delete(stringId);
      };
    }
  }

  /**
   * Play a subtle soft confirmation chime when a newly drawn string locks into place.
   */
  playPlacementConfirm(midi, pan = 0) {
    this.pluck({ stringId: null, midi, velocity: 0.34, pan });
  }

  /**
   * Play a gentle airy shimmer sound when a string is removed.
   */
  playRemoveSound(midi, pan = 0) {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const freq = midiToFreq(midi);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const panner = this._createPanner(pan);

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(80, freq * 0.68), now + 0.22);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    osc.connect(gain);
    gain.connect(panner);
    this._connectOutput(panner);

    osc.start(now);
    osc.stop(now + 0.26);
  }

  /**
   * Continuously bend the pitch of any currently ringing note(s) on a string
   * as the user stretches or shortens that string in real time.
   */
  bendString(stringId, newMidi) {
    const list = this.activeVoices.get(stringId);
    if (!list || !list.length || !this.ctx) return;
    const now = this.ctx.currentTime;
    for (const voice of list) {
      voice.bendToMidi(newMidi, now);
    }
  }

  /**
   * Gently fade out ringing voices when a string is deleted.
   */
  stopString(stringId) {
    const list = this.activeVoices.get(stringId);
    if (!list) return;
    for (const voice of list) {
      voice.fadeOut(0.14);
    }
    this.activeVoices.delete(stringId);
  }

  _createPanner(pan) {
    if (typeof this.ctx.createStereoPanner === 'function') {
      const p = this.ctx.createStereoPanner();
      p.pan.value = pan;
      return p;
    }
    return this.ctx.createGain();
  }

  _connectOutput(node) {
    node.connect(this.dryGain);
    node.connect(this.convolver);
  }

  _playPianoSampleVoice({ sampleMidi, buffer }, targetMidi, velocity, pan) {
    const now = this.ctx.currentTime;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;

    const initialRate = Math.pow(2, (targetMidi - sampleMidi) / 12);
    source.playbackRate.setValueAtTime(initialRate, now);

    // Velocity-mapped brightness: soft plucks sound intimate/warm, fast plucks sparkle
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1600 + Math.pow(velocity, 1.35) * 14500, now);
    filter.Q.value = 0.55;

    const gain = this.ctx.createGain();
    const peakGain = 0.12 + Math.pow(velocity, 1.45) * 0.78;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.004);
    // Natural tail envelope (Salamander recordings are ~3.5-5s)
    const releaseDur = Math.min(buffer.duration / Math.max(0.4, initialRate), 4.8);
    gain.gain.setTargetAtTime(0.0001, now + Math.max(0.4, releaseDur * 0.58), 0.7);

    const panner = this._createPanner(pan);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    this._connectOutput(panner);

    const voice = {
      onEnded: null,
      bendToMidi(newMidi, t) {
        const clampedRate = Math.max(0.25, Math.min(4.0, Math.pow(2, (newMidi - sampleMidi) / 12)));
        source.playbackRate.setTargetAtTime(clampedRate, t, 0.022);
      },
      fadeOut(sec = 0.1) {
        const t = source.context.currentTime;
        gain.gain.cancelScheduledValues(t);
        gain.gain.setTargetAtTime(0.0001, t, sec / 3);
        try { source.stop(t + sec + 0.05); } catch (_) {}
      },
    };

    source.onended = () => {
      try {
        source.disconnect();
        filter.disconnect();
        gain.disconnect();
        panner.disconnect();
      } catch (_) {}
      if (voice.onEnded) voice.onEnded();
    };

    source.start(now);
    return voice;
  }

  /**
   * Warm acoustic harp / nylon-plucked string synthesis (supports real-time pitch bend).
   */
  _playPluckedHarpVoice(targetMidi, velocity, pan) {
    const now = this.ctx.currentTime;
    const baseFreq = midiToFreq(targetMidi);

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const osc3 = this.ctx.createOscillator();
    osc1.type = 'triangle';
    osc2.type = 'sine';
    osc3.type = 'sawtooth';

    osc1.frequency.setValueAtTime(baseFreq, now);
    osc2.frequency.setValueAtTime(baseFreq * 2, now);
    osc3.frequency.setValueAtTime(baseFreq * 1.002, now);

    const g1 = this.ctx.createGain();
    const g2 = this.ctx.createGain();
    const g3 = this.ctx.createGain();
    g1.gain.value = 0.65;
    g2.gain.value = 0.24;
    g3.gain.value = 0.16;

    // Brief pluck transient burst (filtered noise simulating fingertip on string)
    const noiseLen = Math.floor(this.ctx.sampleRate * 0.025);
    const noiseBuf = this.ctx.createBuffer(1, noiseLen, this.ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < noiseLen; i++) {
      nd[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / noiseLen, 2.2);
    }
    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    const noiseGain = this.ctx.createGain();
    noiseGain.gain.value = 0.22 * velocity;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const startCut = Math.min(14000, baseFreq * (3.5 + velocity * 7.5));
    filter.frequency.setValueAtTime(startCut, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(240, baseFreq * 1.45), now + 1.8);
    filter.Q.value = 1.1;

    const amp = this.ctx.createGain();
    const peak = 0.1 + Math.pow(velocity, 1.35) * 0.56;
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(peak, now + 0.005);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + 3.2);

    const panner = this._createPanner(pan);

    osc1.connect(g1); g1.connect(filter);
    osc2.connect(g2); g2.connect(filter);
    osc3.connect(g3); g3.connect(filter);
    noiseSrc.connect(noiseGain); noiseGain.connect(filter);
    filter.connect(amp);
    amp.connect(panner);
    this._connectOutput(panner);

    osc1.start(now);
    osc2.start(now);
    osc3.start(now);
    noiseSrc.start(now);

    const stopTime = now + 3.35;
    osc1.stop(stopTime);
    osc2.stop(stopTime);
    osc3.stop(stopTime);

    const voice = {
      onEnded: null,
      bendToMidi(newMidi, t) {
        const f = midiToFreq(newMidi);
        osc1.frequency.setTargetAtTime(f, t, 0.022);
        osc2.frequency.setTargetAtTime(f * 2, t, 0.022);
        osc3.frequency.setTargetAtTime(f * 1.002, t, 0.022);
      },
      fadeOut(sec = 0.1) {
        const t = osc1.context.currentTime;
        amp.gain.cancelScheduledValues(t);
        amp.gain.setTargetAtTime(0.0001, t, sec / 3);
        try {
          osc1.stop(t + sec + 0.05);
          osc2.stop(t + sec + 0.05);
          osc3.stop(t + sec + 0.05);
        } catch (_) {}
      },
    };

    osc1.onended = () => {
      try {
        osc1.disconnect(); osc2.disconnect(); osc3.disconnect();
        filter.disconnect(); amp.disconnect(); panner.disconnect();
      } catch (_) {}
      if (voice.onEnded) voice.onEnded();
    };

    return voice;
  }

  /**
   * Ethereal crystalline celesta/glass voice with shimmer harmonics and live pitch bend.
   */
  _playCelestaVoice(targetMidi, velocity, pan) {
    const now = this.ctx.currentTime;
    const baseFreq = midiToFreq(targetMidi);

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const osc3 = this.ctx.createOscillator();
    osc1.type = 'sine';
    osc2.type = 'sine';
    osc3.type = 'triangle';

    osc1.frequency.setValueAtTime(baseFreq, now);
    osc2.frequency.setValueAtTime(baseFreq * 2, now);
    osc3.frequency.setValueAtTime(baseFreq * 3.998, now);

    const g1 = this.ctx.createGain();
    const g2 = this.ctx.createGain();
    const g3 = this.ctx.createGain();
    g1.gain.value = 0.72;
    g2.gain.value = 0.22;
    g3.gain.setValueAtTime(0.14 * velocity, now);
    g3.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);

    const amp = this.ctx.createGain();
    const peak = 0.08 + Math.pow(velocity, 1.35) * 0.44;
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(peak, now + 0.008);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + 3.4);

    const panner = this._createPanner(pan);
    osc1.connect(g1); g1.connect(amp);
    osc2.connect(g2); g2.connect(amp);
    osc3.connect(g3); g3.connect(amp);
    amp.connect(panner);
    this._connectOutput(panner);

    osc1.start(now);
    osc2.start(now);
    osc3.start(now);
    osc1.stop(now + 3.5);
    osc2.stop(now + 3.5);
    osc3.stop(now + 0.65);

    const voice = {
      onEnded: null,
      bendToMidi(newMidi, t) {
        const f = midiToFreq(newMidi);
        osc1.frequency.setTargetAtTime(f, t, 0.022);
        osc2.frequency.setTargetAtTime(f * 2, t, 0.022);
        osc3.frequency.setTargetAtTime(f * 3.998, t, 0.022);
      },
      fadeOut(sec = 0.1) {
        const t = osc1.context.currentTime;
        amp.gain.cancelScheduledValues(t);
        amp.gain.setTargetAtTime(0.0001, t, sec / 3);
        try {
          osc1.stop(t + sec + 0.05);
          osc2.stop(t + sec + 0.05);
        } catch (_) {}
      },
    };

    osc1.onended = () => {
      try {
        osc1.disconnect(); osc2.disconnect(); osc3.disconnect();
        amp.disconnect(); panner.disconnect();
      } catch (_) {}
      if (voice.onEnded) voice.onEnded();
    };

    return voice;
  }

  /**
   * Emergency fallback synth piano (only used if MP3 samples are still loading on first pluck).
   */
  _playSynthPianoVoice(targetMidi, velocity, pan) {
    return this._playPluckedHarpVoice(targetMidi, velocity, pan);
  }
}
