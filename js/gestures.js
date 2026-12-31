/**
 * Gesture Engine for Air String
 *
 * Implements every hand interaction from the reel & caption:
 *  1. 3-Finger Pinch (thumb 4 + index 8 + middle 12) with hand-size normalization,
 *     2-of-3 hold resilience, and grace frames so a single tracking slip never drops a string.
 *  2. Two-hand pinch -> draw & stretch a glowing string of light between both hands;
 *     release -> lock string in mid-air.
 *  3. Single-hand pinch on an existing string endpoint -> stretch / re-angle / live pitch-bend
 *     even while the string is actively ringing!
 *  4. Shrink a string below minimum length -> remove string ("<Note> string removed").
 *  5. 5-fingertip line-segment crossing detection -> velocity-sensitive plucking across all 10 fingers!
 */

import {
  FINGERTIP_PALETTE,
  MIN_STRING_NORM_LEN,
  lengthToMidiFloat,
  quantizeMidi,
  midiToNoteName,
  midiToColor,
} from './music.js';
import { AirStringModel } from './string-physics.js';

const PINCH_ENTER_TI = 0.44; // thumb-to-index ratio to start 3-finger pinch
const PINCH_ENTER_TM = 0.48; // thumb-to-middle ratio to start 3-finger pinch
const PINCH_ENTER_IM = 0.48; // index-to-middle ratio to start 3-finger pinch
const PINCH_HOLD_THUMB_ANY = 0.52; // while pinching, thumb staying close to index OR middle holds it!
const PINCH_GRACE_MS = 140; // tolerate brief single-frame tracking blips without dropping a string
const PLUCK_COOLDOWN_MS = 135; // per-fingertip + string cooldown
const STRING_GLOBAL_COOLDOWN_MS = 65; // prevent 4 fingers on same hand firing duplicate stacked plucks
const ENDPOINT_GRAB_RADIUS_PX = 62;

/**
 * Exact 2D line segment intersection between A(p1->p2) and B(q1->q2).
 * Returns { x, y, u, side } where u is [0..1] along segment B, or null if no crossing.
 */
export function intersectSegments(p1x, p1y, p2x, p2y, q1x, q1y, q2x, q2y) {
  const rX = p2x - p1x;
  const rY = p2y - p1y;
  const sX = q2x - q1x;
  const sY = q2y - q1y;

  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-7) return null;

  const qpX = q1x - p1x;
  const qpY = q1y - p1y;

  const t = (qpX * sY - qpY * sX) / denom;
  const u = (qpX * rY - qpY * rX) / denom;

  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    // Sign of cross product tells which direction the finger crossed the string
    const side = denom >= 0 ? 1 : -1;
    return {
      x: q1x + u * sX,
      y: q1y + u * sY,
      u,
      side,
    };
  }
  return null;
}

/**
 * Adaptive exponential smoothing factor: steady when still, snappy when moving fast.
 */
function smoothPoint(prev, next, dtSec) {
  if (!prev) return { x: next.x, y: next.y };
  const dist = Math.hypot(next.x - prev.x, next.y - prev.y);
  const speed = dist / Math.max(0.008, dtSec);
  // Higher speed -> higher alpha (less lag on fast plucks); still -> low alpha (zero jitter)
  const alpha = Math.max(0.24, Math.min(0.86, 0.24 + speed * 0.42));
  return {
    x: prev.x + (next.x - prev.x) * alpha,
    y: prev.y + (next.y - prev.y) * alpha,
  };
}

export class GestureEngine {
  constructor({ audio, fx, getStageSize, getScaleKey, getMirrored }) {
    this.audio = audio;
    this.fx = fx;
    this.getStageSize = getStageSize;
    this.getScaleKey = getScaleKey;
    this.getMirrored = getMirrored;

    /** @type {AirStringModel[]} */
    this.strings = [];

    /** Live preview string being drawn between two pinching hands */
    this.draftString = null;

    /** Active single-hand endpoint edit: { handKey, stringId, end: 'p1'|'p2', originalNote } */
    this.activeEdit = null;

    /** Persistent tracked hand state keyed by stable slot ('hand-0', 'hand-1') */
    this.handStates = new Map();

    /** Last rendered hands for canvas display */
    this.visibleHands = [];

    /** Pluck cooldown map: `${tipKey}:${stringId}` -> timestampMs */
    this.pluckCooldowns = new Map();
    /** Global per-string cooldown map: stringId -> timestampMs */
    this.stringCooldowns = new Map();

    /** Last timestamp processed */
    this.lastUpdateMs = performance.now();
  }

  /**
   * Convert MediaPipe normalized landmark (0..1) into stage normalized coordinates
   * accounting for mirror toggle and object-fit: cover cropping of the video feed.
   */
  _mapLandmark(lm, videoAspect, stageW, stageH) {
    const mirror = this.getMirrored();
    let nx = mirror ? 1 - lm.x : lm.x;
    let ny = lm.y;

    // Account for CSS/canvas object-fit: cover mapping so hand landmarks sit EXACTLY on the user's fingers
    if (videoAspect > 0 && stageW > 0 && stageH > 0) {
      const stageAspect = stageW / stageH;
      if (videoAspect > stageAspect) {
        // Video cropped horizontally
        const scale = videoAspect / stageAspect;
        nx = (nx - 0.5) * scale + 0.5;
      } else {
        // Video cropped vertically
        const scale = stageAspect / videoAspect;
        ny = (ny - 0.5) * scale + 0.5;
      }
    }

    return { x: nx, y: ny, z: lm.z || 0 };
  }

  /**
   * Match newly detected hands to existing hand slots by nearest wrist position
   * so MediaPipe's occasional Left/Right label swap doesn't glitch trails or pinches.
   */
  _assignStableSlots(rawHands, videoAspect, stageW, stageH) {
    const mapped = rawHands.map((h, idx) => {
      const pts = h.landmarks.map((lm) => this._mapLandmark(lm, videoAspect, stageW, stageH));
      return {
        rawIndex: idx,
        handedness: h.handedness,
        landmarks: pts,
        wrist: pts[0],
      };
    });

    const existingKeys = Array.from(this.handStates.keys());
    const usedKeys = new Set();
    const assigned = [];

    for (const hand of mapped) {
      let bestKey = null;
      let bestDist = 0.65; // generous tracking gate so fast hand sweeps keep their stable slot
      for (const key of existingKeys) {
        if (usedKeys.has(key)) continue;
        const st = this.handStates.get(key);
        if (!st || !st.wrist) continue;
        const d = Math.hypot(hand.wrist.x - st.wrist.x, hand.wrist.y - st.wrist.y);
        if (d < bestDist) {
          bestDist = d;
          bestKey = key;
        }
      }
      if (!bestKey) {
        bestKey = !usedKeys.has('hand-0') ? 'hand-0' : 'hand-1';
      }
      usedKeys.add(bestKey);
      assigned.push({ key: bestKey, hand });
    }

    return assigned;
  }

  /**
   * Process latest MediaPipe hand results.
   */
  updateHands(rawHands, nowMs, videoAspect = 16 / 9) {
    const { width: stageW, height: stageH } = this.getStageSize();
    const dtSec = Math.max(0.008, Math.min(0.1, (nowMs - this.lastUpdateMs) / 1000));
    this.lastUpdateMs = nowMs;

    const assigned = this._assignStableSlots(rawHands, videoAspect, stageW, stageH);
    const seenKeys = new Set();
    const currentVisible = [];

    for (const { key, hand } of assigned) {
      seenKeys.add(key);
      let state = this.handStates.get(key);
      if (!state) {
        state = {
          key,
          wrist: null,
          pinching: false,
          pinchEnterFrames: 0,
          pinchLostSince: 0,
          pinchPos: null,
          tips: new Map(), // landmarkIdx -> { x, y, prevX, prevY }
          lastSeenMs: nowMs,
        };
        this.handStates.set(key, state);
      }

      state.lastSeenMs = nowMs;
      state.wrist = hand.wrist;
      state.landmarks = hand.landmarks;
      state.handedness = hand.handedness;

      // Measure hand scale (wrist 0 -> middle MCP 9) in pixel-aspect-corrected normalized units
      const aspect = stageH > 0 ? stageW / stageH : 16 / 9;
      const distMetric = (a, b) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

      const handScale = Math.max(0.08, distMetric(hand.landmarks[0], hand.landmarks[9]));

      // 3-Finger Pinch: Thumb (4), Index (8), Middle (12)
      const thumb = hand.landmarks[4];
      const index = hand.landmarks[8];
      const middle = hand.landmarks[12];

      const dTI = distMetric(thumb, index) / handScale;
      const dTM = distMetric(thumb, middle) / handScale;
      const dIM = distMetric(index, middle) / handScale;

      const rawPinchPos = {
        x: (thumb.x + index.x + middle.x) / 3,
        y: (thumb.y + index.y + middle.y) / 3,
      };

      if (!state.pinching) {
        if (dTI < PINCH_ENTER_TI && dTM < PINCH_ENTER_TM && dIM < PINCH_ENTER_IM) {
          state.pinchEnterFrames++;
          if (state.pinchEnterFrames >= 2) {
            state.pinching = true;
            state.pinchLostSince = 0;
            state.pinchPos = rawPinchPos;
          }
        } else {
          state.pinchEnterFrames = 0;
        }
      } else {
        // Hold pinch as long as thumb stays close to EITHER index OR middle:
        // one tracking slip on index or middle never drops the string, yet opening the hand releases crisply!
        if (Math.min(dTI, dTM) < PINCH_HOLD_THUMB_ANY) {
          state.pinchLostSince = 0;
          state.pinchPos = smoothPoint(state.pinchPos, rawPinchPos, dtSec);
        } else {
          if (state.pinchLostSince === 0) state.pinchLostSince = nowMs;
          if (nowMs - state.pinchLostSince > PINCH_GRACE_MS) {
            state.pinching = false;
            state.pinchEnterFrames = 0;
            state.pinchLostSince = 0;
          }
        }
      }

      // Smooth all 5 fingertips, push comet trails, and run crossing pluck detection
      const renderedTips = [];
      for (const spec of FINGERTIP_PALETTE) {
        const rawTip = hand.landmarks[spec.landmark];
        const prevRec = state.tips.get(spec.landmark);
        const smoothed = smoothPoint(prevRec, rawTip, dtSec);

        const prevX = prevRec ? prevRec.x : smoothed.x;
        const prevY = prevRec ? prevRec.y : smoothed.y;

        state.tips.set(spec.landmark, {
          x: smoothed.x,
          y: smoothed.y,
          prevX,
          prevY,
        });

        const px = smoothed.x * stageW;
        const py = smoothed.y * stageH;
        this.fx.pushTrailPoint(`${key}:${spec.landmark}`, px, py, spec.color, spec.hue, nowMs);

        renderedTips.push({
          landmark: spec.landmark,
          x: px,
          y: py,
          color: spec.color,
          glow: spec.glow,
          hue: spec.hue,
        });

        // Only pluck strings when this hand is NOT currently pinching
        if (!state.pinching && prevRec) {
          this._checkTipPlucks(
            `${key}:${spec.landmark}`,
            prevX * stageW,
            prevY * stageH,
            px,
            py,
            dtSec,
            nowMs,
            stageW,
            stageH,
          );
        }
      }

      currentVisible.push({
        key,
        handedness: hand.handedness,
        landmarks: hand.landmarks,
        tips: renderedTips,
        pinching: state.pinching,
        pinchPosPx: state.pinchPos
          ? { x: state.pinchPos.x * stageW, y: state.pinchPos.y * stageH }
          : null,
      });
    }

    // Expire hands that vanished past grace period
    for (const [key, state] of this.handStates.entries()) {
      if (!seenKeys.has(key) && nowMs - state.lastSeenMs > PINCH_GRACE_MS) {
        state.pinching = false;
        this.handStates.delete(key);
      }
    }

    this.visibleHands = currentVisible;

    // Resolve string creation (2 pinching hands) and endpoint stretching/bending (1 pinching hand)
    this._updatePinchActions(stageW, stageH);
  }

  _checkTipPlucks(tipKey, p1x, p1y, p2x, p2y, dtSec, nowMs, stageW, stageH) {
    const movePx = Math.hypot(p2x - p1x, p2y - p1y);
    if (movePx < 1.8) return;

    const speedPxSec = movePx / Math.max(0.01, dtSec);
    // Map speed (~90 px/s gentle -> ~1500 px/s forceful) into velocity 0.16..1.0
    const velocity = Math.max(0.16, Math.min(1.0, (speedPxSec - 75) / 1350));

    for (const str of this.strings) {
      const lastGlobal = this.stringCooldowns.get(str.id) || 0;
      if (nowMs - lastGlobal < STRING_GLOBAL_COOLDOWN_MS) continue;

      const coolKey = `${tipKey}:${str.id}`;
      const lastHit = this.pluckCooldowns.get(coolKey) || 0;
      if (nowMs - lastHit < PLUCK_COOLDOWN_MS) continue;

      const s1x = str.x1 * stageW;
      const s1y = str.y1 * stageH;
      const s2x = str.x2 * stageW;
      const s2y = str.y2 * stageH;

      const hit = intersectSegments(p1x, p1y, p2x, p2y, s1x, s1y, s2x, s2y);
      if (hit) {
        this.pluckCooldowns.set(coolKey, nowMs);
        this.stringCooldowns.set(str.id, nowMs);
        this.triggerPluck(str, hit.u, hit.x, hit.y, velocity, hit.side, stageW);
      }
    }
  }

  /**
   * Public pluck trigger (shared by MediaPipe fingertips AND mouse/touch sweeping).
   */
  triggerPluck(str, u, hitX, hitY, velocity, direction = 1, stageW = 1280) {
    str.excite(u, velocity, direction);
    const pan = ((hitX / Math.max(1, stageW)) - 0.5) * 1.3;
    this.audio.pluck({
      stringId: str.id,
      midi: str.liveMidi,
      velocity,
      pan,
    });
    this.fx.spawnPluckBurst(hitX, hitY, str.color.hue, velocity);
  }

  _findNearestEndpoint(normPt, stageW, stageH) {
    const px = normPt.x * stageW;
    const py = normPt.y * stageH;
    let best = null;
    let bestDist = ENDPOINT_GRAB_RADIUS_PX;

    for (const str of this.strings) {
      const d1 = Math.hypot(str.x1 * stageW - px, str.y1 * stageH - py);
      if (d1 < bestDist) {
        bestDist = d1;
        best = { str, end: 'p1' };
      }
      const d2 = Math.hypot(str.x2 * stageW - px, str.y2 * stageH - py);
      if (d2 < bestDist) {
        bestDist = d2;
        best = { str, end: 'p2' };
      }
    }
    return best;
  }

  _updatePinchActions(stageW, stageH) {
    const pinchingHands = Array.from(this.handStates.values()).filter(
      (st) => st.pinching && st.pinchPos,
    );
    const scaleKey = this.getScaleKey();

    // Case A: Ongoing single-hand endpoint edit (stretch / pitch-bend / shrink-to-remove)
    if (this.activeEdit) {
      const hand = pinchingHands.find((h) => h.key === this.activeEdit.handKey);
      const str = this.strings.find((s) => s.id === this.activeEdit.stringId);

      if (hand && str) {
        const nx = Math.max(0.03, Math.min(0.97, hand.pinchPos.x));
        const ny = Math.max(0.05, Math.min(0.95, hand.pinchPos.y));
        const x1 = this.activeEdit.end === 'p1' ? nx : str.x1;
        const y1 = this.activeEdit.end === 'p1' ? ny : str.y1;
        const x2 = this.activeEdit.end === 'p2' ? nx : str.x2;
        const y2 = this.activeEdit.end === 'p2' ? ny : str.y2;

        // Continuous pitch update while stretching -> bends ringing piano note live!
        str.updateGeometry(x1, y1, x2, y2, { scaleKey, continuous: true });
        str.editingEnd = this.activeEdit.end;
        str.markedForDelete = str.normLength < MIN_STRING_NORM_LEN;
        this.audio.bendString(str.id, str.liveMidi);
        return;
      }

      // Pinch released -> finalize edit or remove if shrunk too short
      if (str) {
        str.editingEnd = null;
        if (str.normLength < MIN_STRING_NORM_LEN) {
          this.removeString(str, stageW, stageH);
        } else {
          str.normalizeOrder();
          str.updateGeometry(str.x1, str.y1, str.x2, str.y2, { scaleKey, continuous: false });
          this.audio.bendString(str.id, str.liveMidi);
          str.markedForDelete = false;
          this.fx.showToast(`${str.noteName} string`);
          this.fx.spawnAnchorSparkles(str.x1 * stageW, str.y1 * stageH, str.color.hue, 6);
          this.fx.spawnAnchorSparkles(str.x2 * stageW, str.y2 * stageH, str.color.hue, 6);
        }
      }
      this.activeEdit = null;
      return;
    }

    // Case B: Ongoing two-hand string draw
    if (this.draftString) {
      if (pinchingHands.length >= 2) {
        const a = pinchingHands[0].pinchPos;
        const b = pinchingHands[1].pinchPos;
        const normLen = Math.hypot(b.x - a.x, b.y - a.y);
        const midiFloat = lengthToMidiFloat(normLen);
        const midi = quantizeMidi(midiFloat, scaleKey);
        this.draftString = {
          x1: a.x,
          y1: a.y,
          x2: b.x,
          y2: b.y,
          normLength: normLen,
          midi,
          noteName: midiToNoteName(midi),
          color: midiToColor(midi),
          tooShort: normLen < MIN_STRING_NORM_LEN,
        };
        return;
      }

      // At least one hand released -> lock string if long enough!
      const draft = this.draftString;
      this.draftString = null;
      if (!draft.tooShort) {
        this.commitNewString(draft.x1, draft.y1, draft.x2, draft.y2, stageW, stageH);
      }
      return;
    }

    // Case C: Idle -> check if 2 hands pinched to draw a new string
    if (pinchingHands.length >= 2) {
      const a = pinchingHands[0].pinchPos;
      const b = pinchingHands[1].pinchPos;
      const normLen = Math.hypot(b.x - a.x, b.y - a.y);
      const midi = quantizeMidi(lengthToMidiFloat(normLen), scaleKey);
      this.draftString = {
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
        normLength: normLen,
        midi,
        noteName: midiToNoteName(midi),
        color: midiToColor(midi),
        tooShort: normLen < MIN_STRING_NORM_LEN,
      };
      return;
    }

    // Case D: Idle -> check if 1 hand pinched near an existing string endpoint to stretch/bend it
    if (pinchingHands.length === 1) {
      const hand = pinchingHands[0];
      const hit = this._findNearestEndpoint(hand.pinchPos, stageW, stageH);
      if (hit) {
        this.activeEdit = {
          handKey: hand.key,
          stringId: hit.str.id,
          end: hit.end,
          originalNote: hit.str.noteName,
        };
        hit.str.editingEnd = hit.end;
      }
    }
  }

  commitNewString(x1, y1, x2, y2, stageW, stageH, forcedMidi = null) {
    const str = new AirStringModel({
      x1,
      y1,
      x2,
      y2,
      scaleKey: this.getScaleKey(),
      forcedMidi,
    });
    str.normalizeOrder();
    this.strings.push(str);

    const midX = ((str.x1 + str.x2) / 2) * stageW;
    const pan = (midX / Math.max(1, stageW) - 0.5) * 1.2;
    this.audio.playPlacementConfirm(str.midi, pan);
    str.excite(0.5, 0.32, 1);

    this.fx.spawnAnchorSparkles(str.x1 * stageW, str.y1 * stageH, str.color.hue, 8);
    this.fx.spawnAnchorSparkles(str.x2 * stageW, str.y2 * stageH, str.color.hue, 8);
    this.fx.showToast(`${str.noteName} string`);
    return str;
  }

  removeString(str, stageW, stageH) {
    const idx = this.strings.indexOf(str);
    if (idx === -1) return;
    this.strings.splice(idx, 1);
    this.audio.stopString(str.id);

    const midX = ((str.x1 + str.x2) / 2) * stageW;
    const pan = (midX / Math.max(1, stageW) - 0.5) * 1.2;
    this.audio.playRemoveSound(str.midi, pan);

    this.fx.spawnDissolveBurst(
      str.x1 * stageW,
      str.y1 * stageH,
      str.x2 * stageW,
      str.y2 * stageH,
      str.color.hue,
    );
    this.fx.showToast(`${str.noteName} string removed`);
  }

  undoLastString(stageW, stageH) {
    if (this.strings.length === 0) return;
    const last = this.strings[this.strings.length - 1];
    this.removeString(last, stageW, stageH);
  }

  clearAllStrings(stageW, stageH) {
    while (this.strings.length > 0) {
      const s = this.strings.pop();
      this.audio.stopString(s.id);
      this.fx.spawnDissolveBurst(
        s.x1 * stageW,
        s.y1 * stageH,
        s.x2 * stageW,
        s.y2 * stageH,
        s.color.hue,
      );
    }
    this.fx.showToast('All strings cleared');
  }

  loadPreset(specs, stageW, stageH) {
    this.clearAllStrings(stageW, stageH);
    for (const sp of specs) {
      const str = new AirStringModel({
        x1: sp.x1,
        y1: sp.y1,
        x2: sp.x2,
        y2: sp.y2,
        scaleKey: 'chromatic',
        forcedMidi: sp.midi,
      });
      str.normalizeOrder();
      this.strings.push(str);
      this.fx.spawnAnchorSparkles(str.x1 * stageW, str.y1 * stageH, str.color.hue, 5);
      this.fx.spawnAnchorSparkles(str.x2 * stageW, str.y2 * stageH, str.color.hue, 5);
    }
    this.fx.showToast('Reel 8-string layout loaded');
  }
}
