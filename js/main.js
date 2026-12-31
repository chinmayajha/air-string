/**
 * Air String — Main Application Orchestrator
 *
 * Connects:
 *  - Webcam + MediaPipe HandLandmarker running in a Web Worker (~30 FPS)
 *  - Real Salamander Grand Piano recordings via Web Audio API with live pitch bend
 *  - 60 FPS luminous Canvas renderer + multi-harmonic standing wave physics
 *  - Full mouse/touch parity (draw strings, drag glowing endpoints to bend pitch, sweep to pluck)
 */

import {
  getReelPresetStrings,
  lengthToMidiFloat,
  quantizeMidi,
  midiToNoteName,
  midiToColor,
  MIN_STRING_NORM_LEN,
} from './music.js';
import { AirAudioEngine } from './audio-engine.js';
import { HandTrackerClient } from './tracker-client.js';
import { VisualFXSystem } from './string-physics.js';
import { GestureEngine, intersectSegments } from './gestures.js';
import { AirStringRenderer } from './renderer.js';

const canvas = document.getElementById('stage');
const video = document.getElementById('webcam');

const introOverlay = document.getElementById('intro-overlay');
const introStatus = document.getElementById('intro-status');
const btnStartCamera = document.getElementById('btn-start-camera');
const btnStartDemo = document.getElementById('btn-start-demo');

const controlDock = document.getElementById('control-dock');
const statusDot = document.getElementById('status-dot');
const statusLabel = document.getElementById('status-label');
const btnPreset = document.getElementById('btn-preset');
const btnStrum = document.getElementById('btn-strum');
const btnUndo = document.getElementById('btn-undo');
const btnClear = document.getElementById('btn-clear');
const btnCameraToggle = document.getElementById('btn-camera-toggle');
const btnMute = document.getElementById('btn-mute');
const btnSettings = document.getElementById('btn-settings');

const optionsPanel = document.getElementById('options-panel');
const selectInstrument = document.getElementById('select-instrument');
const selectScale = document.getElementById('select-scale');
const toggleMirror = document.getElementById('toggle-mirror');
const toggleSkeleton = document.getElementById('toggle-skeleton');

// Core subsystems
const renderer = new AirStringRenderer(canvas);
const audio = new AirAudioEngine();
const fx = new VisualFXSystem();

const appState = {
  started: false,
  hasCamera: false,
  cameraStream: null,
  mirrored: true,
  scaleKey: 'chromatic',
  showSkeleton: false,
  arpeggioTimers: [],
  dockWakeTimer: null,
};

const gestures = new GestureEngine({
  audio,
  fx,
  getStageSize: () => ({ width: renderer.width, height: renderer.height }),
  getScaleKey: () => appState.scaleKey,
  getMirrored: () => appState.mirrored,
});

const tracker = new HandTrackerClient({
  targetFps: 30,
  onStatus: (info) => {
    if (info.state === 'loading') {
      setStatus('loading', info.detail);
      introStatus.textContent = info.detail;
    } else if (info.state === 'ready') {
      setStatus('ready', `${info.detail}`);
      introStatus.textContent = `Hand tracking ready (${info.detail})`;
    }
  },
  onResults: (hands, timestampMs) => {
    const videoAspect =
      video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
    gestures.updateHands(hands, timestampMs, videoAspect);
  },
});

// Pointer / Mouse / Touch interaction parity
const pointer = {
  active: false,
  dragging: false,
  mode: 'idle', // 'idle' | 'draw' | 'edit'
  x: 0,
  y: 0,
  prevX: 0,
  prevY: 0,
  lastMoveMs: 0,
  draft: null,
  editTarget: null, // { str, end: 'p1'|'p2' }
  pluckCooldowns: new Map(),
};

function setStatus(kind, text) {
  statusDot.className = 'status-dot';
  if (kind === 'loading') statusDot.classList.add('loading');
  if (kind === 'pointer') statusDot.classList.add('pointer');
  statusLabel.textContent = text;
}

function wakeDockBriefly() {
  controlDock.classList.add('awake');
  clearTimeout(appState.dockWakeTimer);
  appState.dockWakeTimer = setTimeout(() => {
    controlDock.classList.remove('awake');
  }, 2600);
}

function enterStage() {
  appState.started = true;
  introOverlay.classList.add('fade-out');
  controlDock.classList.remove('hidden');
  wakeDockBriefly();
}

async function enableCameraAndTracking() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('Webcam API unavailable (requires HTTPS or localhost).');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30 },
      facingMode: 'user',
    },
    audio: false,
  });

  appState.cameraStream = stream;
  video.srcObject = stream;
  await video.play();
  appState.hasCamera = true;
  btnCameraToggle.classList.add('active');
  btnCameraToggle.textContent = 'Camera On';

  if (!tracker.ready) {
    await tracker.init();
  }
  setStatus('ready', `${tracker.mode === 'worker' ? 'Worker' : 'Main'} (${tracker.delegate || 'OK'})`);
}

function stopCamera() {
  if (appState.cameraStream) {
    for (const track of appState.cameraStream.getTracks()) {
      track.stop();
    }
    appState.cameraStream = null;
  }
  video.srcObject = null;
  appState.hasCamera = false;
  gestures.visibleHands = [];
  btnCameraToggle.classList.remove('active');
  btnCameraToggle.textContent = 'Camera';
  setStatus('pointer', 'Mouse / Touch mode');
}

// Start with Webcam + Hand Tracking
btnStartCamera.addEventListener('click', async () => {
  btnStartCamera.disabled = true;
  btnStartDemo.disabled = true;
  introStatus.textContent = 'Starting audio engine and requesting camera access…';

  // Unlock Web Audio immediately inside the click gesture
  const audioReady = audio.init();

  try {
    await enableCameraAndTracking();
    await audioReady;
    enterStage();
    fx.showToast('Pinch both hands to draw a string', 3400);
  } catch (err) {
    await audioReady;
    enterStage();
    setStatus('pointer', 'Mouse / Touch mode');
    gestures.loadPreset(getReelPresetStrings(), renderer.width, renderer.height);
    fx.showToast('Camera unavailable — sweep or drag with mouse', 4000);
    console.warn('Camera fallback:', err);
  } finally {
    btnStartCamera.disabled = false;
    btnStartDemo.disabled = false;
  }
});

// Start directly in Mouse / Touch Studio Mode with the Reel's 8-string layout
btnStartDemo.addEventListener('click', async () => {
  btnStartCamera.disabled = true;
  btnStartDemo.disabled = true;
  introStatus.textContent = 'Loading concert grand piano samples…';

  await audio.init();
  enterStage();
  setStatus('pointer', 'Mouse / Touch mode');
  gestures.loadPreset(getReelPresetStrings(), renderer.width, renderer.height);
  fx.showToast('Sweep across strings to pluck · drag to draw', 3600);

  btnStartCamera.disabled = false;
  btnStartDemo.disabled = false;
});

// Dock Controls
btnPreset.addEventListener('click', async () => {
  await audio.resume();
  gestures.loadPreset(getReelPresetStrings(), renderer.width, renderer.height);
  wakeDockBriefly();
});

function playArpeggioDemo() {
  for (const t of appState.arpeggioTimers) clearTimeout(t);
  appState.arpeggioTimers = [];

  if (gestures.strings.length === 0) {
    gestures.loadPreset(getReelPresetStrings(), renderer.width, renderer.height);
  }

  // Play a lyrical sequence inspired by the reel's E-major / C#-minor progression
  const byNote = new Map(gestures.strings.map((s) => [s.noteName, s]));
  const reelSequence = ['E6', 'D#6', 'E6', 'D#6', 'E6', 'C#6', 'D#6', 'C#6', 'A5', 'E5', 'G#5', 'C#5', 'D#5', 'E5'];
  const playable = reelSequence.map((n) => byNote.get(n)).filter(Boolean);
  const sequence = playable.length >= 4 ? playable : gestures.strings;

  sequence.forEach((str, idx) => {
    const timer = setTimeout(() => {
      if (!gestures.strings.includes(str)) return;
      const u = 0.35 + (idx % 3) * 0.15;
      const hx = (str.x1 + (str.x2 - str.x1) * u) * renderer.width;
      const hy = (str.y1 + (str.y2 - str.y1) * u) * renderer.height;
      const vel = 0.52 + (idx % 4) * 0.11;
      gestures.triggerPluck(str, u, hx, hy, vel, idx % 2 === 0 ? 1 : -1, renderer.width);
    }, idx * 340);
    appState.arpeggioTimers.push(timer);
  });
}

btnStrum.addEventListener('click', async () => {
  await audio.resume();
  playArpeggioDemo();
  wakeDockBriefly();
});

btnUndo.addEventListener('click', () => {
  gestures.undoLastString(renderer.width, renderer.height);
  wakeDockBriefly();
});

btnClear.addEventListener('click', () => {
  gestures.clearAllStrings(renderer.width, renderer.height);
  wakeDockBriefly();
});

btnCameraToggle.addEventListener('click', async () => {
  await audio.resume();
  if (appState.hasCamera) {
    stopCamera();
    fx.showToast('Camera off — Mouse / Touch mode');
  } else {
    setStatus('loading', 'Enabling camera…');
    try {
      await enableCameraAndTracking();
      fx.showToast('Camera active');
    } catch (err) {
      setStatus('pointer', 'Camera unavailable');
      fx.showToast('Could not access camera');
    }
  }
  wakeDockBriefly();
});

btnMute.addEventListener('click', () => {
  const nextMuted = !audio.muted;
  audio.setMuted(nextMuted);
  btnMute.textContent = nextMuted ? 'Muted' : 'Sound On';
  btnMute.classList.toggle('active', nextMuted);
  fx.showToast(nextMuted ? 'Audio muted' : 'Audio on');
});

btnSettings.addEventListener('click', () => {
  const open = optionsPanel.classList.toggle('hidden');
  btnSettings.setAttribute('aria-expanded', String(!open));
  btnSettings.classList.toggle('active', !open);
  wakeDockBriefly();
});

selectInstrument.addEventListener('change', (e) => {
  audio.setInstrument(e.target.value);
  const label = e.target.options[e.target.selectedIndex].text;
  fx.showToast(label);
});

selectScale.addEventListener('change', (e) => {
  appState.scaleKey = e.target.value;
  fx.showToast(`Scale: ${e.target.options[e.target.selectedIndex].text}`);
});

toggleMirror.addEventListener('change', (e) => {
  appState.mirrored = e.target.checked;
});

toggleSkeleton.addEventListener('change', (e) => {
  appState.showSkeleton = e.target.checked;
});

// Close options panel when clicking on the canvas
function closeOptionsIfOpen() {
  if (!optionsPanel.classList.contains('hidden')) {
    optionsPanel.classList.add('hidden');
    btnSettings.setAttribute('aria-expanded', 'false');
    btnSettings.classList.remove('active');
  }
}

// Mouse / Touch Interaction Parity on Canvas
function getNormalizedPointer(e) {
  const rect = canvas.getBoundingClientRect();
  const px = e.clientX - rect.left;
  const py = e.clientY - rect.top;
  return {
    px,
    py,
    nx: Math.max(0.02, Math.min(0.98, px / Math.max(1, rect.width))),
    ny: Math.max(0.04, Math.min(0.96, py / Math.max(1, rect.height))),
  };
}

function findPointerEndpoint(px, py) {
  let best = null;
  let bestDist = 28;
  for (const str of gestures.strings) {
    const d1 = Math.hypot(str.x1 * renderer.width - px, str.y1 * renderer.height - py);
    if (d1 < bestDist) {
      bestDist = d1;
      best = { str, end: 'p1' };
    }
    const d2 = Math.hypot(str.x2 * renderer.width - px, str.y2 * renderer.height - py);
    if (d2 < bestDist) {
      bestDist = d2;
      best = { str, end: 'p2' };
    }
  }
  return best;
}

function findStringNearPoint(px, py, maxDist = 18) {
  for (const str of gestures.strings) {
    const x1 = str.x1 * renderer.width;
    const y1 = str.y1 * renderer.height;
    const x2 = str.x2 * renderer.width;
    const y2 = str.y2 * renderer.height;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
    const projX = x1 + t * dx;
    const projY = y1 + t * dy;
    if (Math.hypot(px - projX, py - projY) <= maxDist) {
      return str;
    }
  }
  return null;
}

canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!appState.started) return;
  const { px, py } = getNormalizedPointer(e);
  const str = findStringNearPoint(px, py, 24);
  if (str) {
    gestures.removeString(str, renderer.width, renderer.height);
  }
});

canvas.addEventListener('pointerdown', async (e) => {
  if (!appState.started || e.button === 2) return;
  closeOptionsIfOpen();
  await audio.resume();

  const { px, py, nx, ny } = getNormalizedPointer(e);
  const now = performance.now();
  pointer.active = true;
  pointer.dragging = true;
  pointer.x = px;
  pointer.y = py;
  pointer.prevX = px;
  pointer.prevY = py;
  pointer.lastMoveMs = now;

  // Check if grabbing a glowing string endpoint to stretch / pitch-bend
  const ep = findPointerEndpoint(px, py);
  if (ep) {
    pointer.mode = 'edit';
    pointer.editTarget = ep;
    ep.str.editingEnd = ep.end;
    canvas.setPointerCapture(e.pointerId);
    return;
  }

  // Otherwise start drawing a new string of light
  pointer.mode = 'draw';
  pointer.draft = {
    x1: nx,
    y1: ny,
    x2: nx,
    y2: ny,
    normLength: 0,
    midi: 76,
    noteName: 'E5',
    color: midiToColor(76),
    tooShort: true,
  };
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (!appState.started) return;
  const { px, py, nx, ny } = getNormalizedPointer(e);
  const now = performance.now();
  const dtSec = Math.max(0.008, (now - (pointer.lastMoveMs || now - 16)) / 1000);

  pointer.prevX = pointer.active ? pointer.x : px;
  pointer.prevY = pointer.active ? pointer.y : py;
  pointer.x = px;
  pointer.y = py;
  pointer.active = true;
  pointer.lastMoveMs = now;

  fx.pushTrailPoint('pointer', px, py, '#88e4ff', 194, now);

  if (pointer.mode === 'edit' && pointer.editTarget) {
    const { str, end } = pointer.editTarget;
    const x1 = end === 'p1' ? nx : str.x1;
    const y1 = end === 'p1' ? ny : str.y1;
    const x2 = end === 'p2' ? nx : str.x2;
    const y2 = end === 'p2' ? ny : str.y2;

    str.updateGeometry(x1, y1, x2, y2, { scaleKey: appState.scaleKey, continuous: true });
    str.markedForDelete = str.normLength < MIN_STRING_NORM_LEN;
    audio.bendString(str.id, str.liveMidi);
    return;
  }

  if (pointer.mode === 'draw' && pointer.draft) {
    const d = pointer.draft;
    d.x2 = nx;
    d.y2 = ny;
    d.normLength = Math.hypot(d.x2 - d.x1, d.y2 - d.y1);
    const mf = lengthToMidiFloat(d.normLength);
    d.midi = quantizeMidi(mf, appState.scaleKey);
    d.noteName = midiToNoteName(d.midi);
    d.color = midiToColor(d.midi);
    d.tooShort = d.normLength < MIN_STRING_NORM_LEN;
    return;
  }

  // Hovering/sweeping across strings plucks them (velocity = cursor speed!)
  const movePx = Math.hypot(px - pointer.prevX, py - pointer.prevY);
  if (movePx >= 2) {
    const speedPxSec = movePx / dtSec;
    const velocity = Math.max(0.18, Math.min(1.0, (speedPxSec - 80) / 1450));

    for (const str of gestures.strings) {
      const lastHit = pointer.pluckCooldowns.get(str.id) || 0;
      if (now - lastHit < 120) continue;

      const hit = intersectSegments(
        pointer.prevX,
        pointer.prevY,
        px,
        py,
        str.x1 * renderer.width,
        str.y1 * renderer.height,
        str.x2 * renderer.width,
        str.y2 * renderer.height,
      );
      if (hit) {
        pointer.pluckCooldowns.set(str.id, now);
        gestures.triggerPluck(str, hit.u, hit.x, hit.y, velocity, hit.side, renderer.width);
      }
    }
  }
});

function finishPointerDrag() {
  if (pointer.mode === 'edit' && pointer.editTarget) {
    const { str } = pointer.editTarget;
    str.editingEnd = null;
    if (str.normLength < MIN_STRING_NORM_LEN) {
      gestures.removeString(str, renderer.width, renderer.height);
    } else {
      str.normalizeOrder();
      str.updateGeometry(str.x1, str.y1, str.x2, str.y2, {
        scaleKey: appState.scaleKey,
        continuous: false,
      });
      audio.bendString(str.id, str.liveMidi);
      str.markedForDelete = false;
      fx.showToast(`${str.noteName} string`);
    }
  } else if (pointer.mode === 'draw' && pointer.draft) {
    const d = pointer.draft;
    if (!d.tooShort) {
      gestures.commitNewString(d.x1, d.y1, d.x2, d.y2, renderer.width, renderer.height);
    }
  }

  pointer.dragging = false;
  pointer.mode = 'idle';
  pointer.draft = null;
  pointer.editTarget = null;
}

canvas.addEventListener('pointerup', finishPointerDrag);
canvas.addEventListener('pointercancel', finishPointerDrag);

// Keyboard Shortcuts
window.addEventListener('keydown', async (e) => {
  if (!appState.started) return;
  if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;

  const key = e.key.toLowerCase();
  if (key === 'p') {
    await audio.resume();
    gestures.loadPreset(getReelPresetStrings(), renderer.width, renderer.height);
    wakeDockBriefly();
  } else if (key === ' ') {
    e.preventDefault();
    await audio.resume();
    playArpeggioDemo();
  } else if (key === 'z') {
    gestures.undoLastString(renderer.width, renderer.height);
  } else if (key === 'c') {
    gestures.clearAllStrings(renderer.width, renderer.height);
  } else if (key === 'm') {
    btnMute.click();
  } else if (key === 'd') {
    appState.showSkeleton = !appState.showSkeleton;
    toggleSkeleton.checked = appState.showSkeleton;
    fx.showToast(appState.showSkeleton ? 'Skeleton overlay on' : 'Skeleton overlay off');
  } else if (key === 'f') {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  } else if (key === 'escape') {
    closeOptionsIfOpen();
  }
});

window.addEventListener('resize', () => {
  renderer.resize();
});

// Main 60 FPS Animation Loop
let lastFrameMs = performance.now();

function frame(nowMs) {
  const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
  lastFrameMs = nowMs;

  // Pump webcam frame to MediaPipe Web Worker (~30Hz, backpressure-safe)
  if (appState.hasCamera && tracker.ready) {
    tracker.submitVideoFrame(video, nowMs);
  }

  // Step string standing-wave physics & visual effects
  for (const str of gestures.strings) {
    str.step(dtSec);
  }
  fx.step(dtSec, nowMs);

  // Choose active draft (hand pinch or mouse draw)
  const activeDraft = gestures.draftString || pointer.draft;

  renderer.render({
    video,
    hasCamera: appState.hasCamera,
    mirrored: appState.mirrored,
    strings: gestures.strings,
    draftString: activeDraft,
    visibleHands: gestures.visibleHands,
    pointerState: pointer,
    fx,
    showSkeleton: appState.showSkeleton,
    trackingFps: tracker.trackingFps,
    trackerMode: tracker.mode === 'worker' ? `Worker/${tracker.delegate}` : tracker.mode,
    nowMs,
  });

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

// Expose clean diagnostics & scripting hook for verification / external tooling
window.__airString = {
  audio,
  tracker,
  gestures,
  fx,
  renderer,
  state: appState,
  playArpeggioDemo,
  loadReelPreset: () => gestures.loadPreset(getReelPresetStrings(), renderer.width, renderer.height),
};
