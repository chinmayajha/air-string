/**
 * High-craft 60 FPS Canvas 2D Renderer for Air String.
 *
 * Recreates the ethereal luminous look of the reel:
 *  - Mirrored full-bleed webcam (or rich obsidian twilight backdrop in Demo/Mouse mode)
 *  - Subtle cinematic vignette so light strings glow with crisp contrast
 *  - Pitch-colored multi-layer additive neon light strings + bright white-hot core
 *  - Vibrating multi-harmonic standing waves + translucent ghost harmonic envelopes
 *  - Glowing circular pinch halos & centered large italic serif pitch readouts when drawing/bending
 *  - Expanding concentric shockwave rings & drifting light dust particles on pluck
 *  - Five-color fingertip pinpoint orbs + smooth tapered luminous comet motion ribbons
 *  - Top-left italic serif status toast ("D#6 string", "A5 string removed")
 *  - Optional @yurii17k-inspired debug hand skeleton overlay
 */

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const SERIF_FONT = '"Cormorant Garamond", "Instrument Serif", Georgia, "Times New Roman", serif';

export class AirStringRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.resize();
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  render({
    video,
    hasCamera,
    mirrored,
    strings,
    draftString,
    visibleHands,
    pointerState,
    fx,
    showSkeleton,
    trackingFps,
    trackerMode,
    nowMs,
  }) {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    // 1. Background: mirrored webcam or atmospheric twilight studio stage
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    if (hasCamera && video && video.readyState >= 2 && video.videoWidth > 0) {
      this._drawCoverVideo(ctx, video, w, h, mirrored);
      // Gentle dark film grade + edge vignette so neon light strings pop vividly
      ctx.fillStyle = 'rgba(8, 10, 18, 0.24)';
      ctx.fillRect(0, 0, w, h);
    } else {
      this._drawAmbientStage(ctx, w, h, nowMs);
    }
    this._drawVignette(ctx, w, h);
    ctx.restore();

    // 2. Ambient drifting bottom bokeh motes
    this._drawBokeh(ctx, fx.bokeh, w, h);

    // 3. Placed luminous strings
    for (const str of strings) {
      this._drawPlacedString(ctx, str, w, h);
    }

    // 4. Draft string currently being drawn (two-hand pinch or mouse drag)
    if (draftString) {
      this._drawDraftString(ctx, draftString, w, h);
    }

    // 5. Shockwave ripples & sparkle particles
    this._drawShockwaves(ctx, fx.shockwaves);
    this._drawParticles(ctx, fx.particles);

    // 6. Fingertip comet motion trails & glowing jewel orbs
    this._drawCometTrails(ctx, fx.trails, nowMs);
    this._drawHandOverlays(ctx, visibleHands, w, h, showSkeleton);

    // 7. Mouse/pointer orb when interacting without camera (or moving cursor)
    if (pointerState && pointerState.active && nowMs - pointerState.lastMoveMs < 1800) {
      this._drawPointerOrb(ctx, pointerState.x, pointerState.y, pointerState.dragging);
    }

    // 8. Top-left italic serif status toast (e.g., "D#6 string", "A5 string removed")
    if (fx.toast.alpha > 0.01 && fx.toast.text) {
      this._drawToast(ctx, fx.toast.text, fx.toast.alpha);
    }

    // 9. Optional @yurii17k-inspired compact telemetry panel when skeleton debug mode is ON
    if (showSkeleton) {
      this._drawDebugHud(ctx, w, h, visibleHands, strings, trackingFps, trackerMode);
    }
  }

  _drawCoverVideo(ctx, video, w, h, mirrored) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const vAspect = vw / vh;
    const sAspect = w / h;

    let drawW = w;
    let drawH = h;
    let offsetX = 0;
    let offsetY = 0;

    if (vAspect > sAspect) {
      drawH = h;
      drawW = h * vAspect;
      offsetX = (w - drawW) / 2;
    } else {
      drawW = w;
      drawH = w / vAspect;
      offsetY = (h - drawH) / 2;
    }

    ctx.save();
    if (mirrored) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, offsetX, offsetY, drawW, drawH);
    ctx.restore();
  }

  _drawAmbientStage(ctx, w, h, nowMs) {
    // Rich dark midnight studio stage with breathing aurora undertones
    const t = nowMs * 0.00025;
    const base = ctx.createLinearGradient(0, 0, w, h);
    base.addColorStop(0, '#070912');
    base.addColorStop(0.5, '#0c0d1b');
    base.addColorStop(1, '#090714');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);

    // Subtle shifting cyan & violet atmospheric mist
    const g1 = ctx.createRadialGradient(
      w * (0.28 + Math.sin(t) * 0.05),
      h * 0.36,
      10,
      w * 0.28,
      h * 0.36,
      Math.max(w, h) * 0.55,
    );
    g1.addColorStop(0, 'rgba(56, 178, 224, 0.11)');
    g1.addColorStop(1, 'rgba(56, 178, 224, 0)');
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, w, h);

    const g2 = ctx.createRadialGradient(
      w * (0.72 + Math.cos(t * 0.8) * 0.05),
      h * 0.44,
      10,
      w * 0.72,
      h * 0.44,
      Math.max(w, h) * 0.58,
    );
    g2.addColorStop(0, 'rgba(168, 92, 246, 0.12)');
    g2.addColorStop(1, 'rgba(168, 92, 246, 0)');
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, w, h);
  }

  _drawVignette(ctx, w, h) {
    const grad = ctx.createRadialGradient(
      w * 0.5,
      h * 0.5,
      Math.min(w, h) * 0.32,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.78,
    );
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(1, 'rgba(4, 5, 12, 0.48)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  _drawBokeh(ctx, bokeh, w, h) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const b of bokeh) {
      const alpha = b.baseAlpha * (0.65 + 0.35 * Math.sin(b.phase));
      const x = b.x * w;
      const y = b.y * h;
      const grad = ctx.createRadialGradient(x, y, 0, x, y, b.r * 3.2);
      grad.addColorStop(0, `hsla(${b.hue}, 95%, 82%, ${alpha.toFixed(3)})`);
      grad.addColorStop(0.45, `hsla(${b.hue}, 90%, 66%, ${(alpha * 0.4).toFixed(3)})`);
      grad.addColorStop(1, `hsla(${b.hue}, 90%, 60%, 0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, b.r * 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawPlacedString(ctx, str, w, h) {
    const x1 = str.x1 * w;
    const y1 = str.y1 * h;
    const x2 = str.x2 * w;
    const y2 = str.y2 * h;

    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenPx = Math.hypot(dx, dy) || 1;
    const nx = -dy / lenPx;
    const ny = dx / lenPx;

    const hue = str.markedForDelete ? 352 : str.color.hue;
    const energy = str.energy;
    const isEditing = str.editingEnd !== null;

    // Sample points along the vibrating string
    const segments = Math.max(24, Math.min(72, Math.round(lenPx / 10)));
    const pts = [];
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const disp = str.displacementAt(t);
      pts.push({
        x: x1 + dx * t + nx * disp,
        y: y1 + dy * t + ny * disp,
      });
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Ghost harmonic envelope arcs when vibrating strongly (distinctive visual in the reel!)
    if (energy > 0.08) {
      const ghostAlpha = Math.min(0.48, energy * 0.52);
      for (const sign of [-1, 1]) {
        ctx.beginPath();
        for (let i = 0; i <= segments; i++) {
          const t = i / segments;
          const env = str.envelopeAt(t) * sign;
          const px = x1 + dx * t + nx * env;
          const py = y1 + dy * t + ny * env;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = `hsla(${hue}, 96%, 82%, ${(ghostAlpha * 0.65).toFixed(3)})`;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
    }

    // Pass 1: Wide ethereal outer bloom
    this._tracePolyline(ctx, pts);
    ctx.strokeStyle = `hsla(${hue}, 96%, 68%, ${(0.18 + energy * 0.24).toFixed(3)})`;
    ctx.lineWidth = 18 + energy * 10;
    ctx.stroke();

    // Pass 2: Mid luminous neon body
    this._tracePolyline(ctx, pts);
    ctx.strokeStyle = `hsla(${hue}, 98%, 74%, ${(0.46 + energy * 0.34).toFixed(3)})`;
    ctx.lineWidth = 8.5 + energy * 4.5;
    ctx.stroke();

    // Pass 3: Tight inner glow
    this._tracePolyline(ctx, pts);
    ctx.strokeStyle = `hsla(${hue}, 100%, 86%, ${(0.82 + energy * 0.18).toFixed(3)})`;
    ctx.lineWidth = 4.2 + energy * 1.6;
    ctx.stroke();

    // Pass 4: Crisp pure white-hot filament core
    this._tracePolyline(ctx, pts);
    ctx.strokeStyle = str.markedForDelete
      ? 'rgba(255, 195, 205, 0.92)'
      : 'rgba(255, 255, 255, 0.97)';
    ctx.lineWidth = 2.0 + energy * 1.1;
    ctx.stroke();

    // Glowing anchor pin nodes at both ends
    this._drawAnchorNode(ctx, x1, y1, hue, energy, str.editingEnd === 'p1');
    this._drawAnchorNode(ctx, x2, y2, hue, energy, str.editingEnd === 'p2');
    ctx.restore();

    // Note label: left-aligned above left anchor when resting; big & centered while stretching/bending
    const leftX = x1 <= x2 ? x1 : x2;
    const leftY = x1 <= x2 ? y1 : y2;

    if (isEditing) {
      const midX = (x1 + x2) / 2;
      const midY = (y1 + y2) / 2 - 26;
      const label = str.markedForDelete ? `Release to remove ${str.noteName}` : str.noteName;
      this._drawSerifLabel(ctx, label, midX, midY, str.markedForDelete ? 22 : 34, 'center', 0.98);
    } else {
      const labelX = leftX + 16;
      const labelY = leftY - 17;
      this._drawSerifLabel(ctx, str.noteName, labelX, labelY, 21, 'left', 0.86 + energy * 0.14);
    }
  }

  _drawDraftString(ctx, draft, w, h) {
    const x1 = draft.x1 * w;
    const y1 = draft.y1 * h;
    const x2 = draft.x2 * w;
    const y2 = draft.y2 * h;
    const hue = draft.tooShort ? 210 : draft.color.hue;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    // Outer bloom
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = `hsla(${hue}, 96%, 70%, ${draft.tooShort ? 0.14 : 0.28})`;
    ctx.lineWidth = 20;
    ctx.stroke();

    // Mid neon
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = `hsla(${hue}, 100%, 76%, ${draft.tooShort ? 0.35 : 0.65})`;
    ctx.lineWidth = 8.5;
    ctx.stroke();

    // White core
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = draft.tooShort ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.98)';
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Prominent luminous pinch halos on BOTH endpoints (matches f_2.5.jpg!)
    this._drawAnchorNode(ctx, x1, y1, hue, 0.7, true);
    this._drawAnchorNode(ctx, x2, y2, hue, 0.7, true);
    ctx.restore();

    // Large floating italic serif pitch label centered above the string (matches f_2.5.jpg!)
    if (!draft.tooShort) {
      const midX = (x1 + x2) / 2;
      const midY = (y1 + y2) / 2 - 26;
      this._drawSerifLabel(ctx, draft.noteName, midX, midY, 36, 'center', 0.98);
    }
  }

  _drawAnchorNode(ctx, x, y, hue, energy, activeRing) {
    const outerR = activeRing ? 30 : 16 + energy * 6;
    const grad = ctx.createRadialGradient(x, y, 0, x, y, outerR);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
    grad.addColorStop(0.24, `hsla(${hue}, 100%, 84%, 0.85)`);
    grad.addColorStop(0.55, `hsla(${hue}, 96%, 68%, 0.28)`);
    grad.addColorStop(1, `hsla(${hue}, 96%, 60%, 0)`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, outerR, 0, Math.PI * 2);
    ctx.fill();

    // Crisp luminous ring around active pinched endpoints (matches f_0.5.jpg, f_2.5.jpg, f_14.0.jpg!)
    if (activeRing) {
      ctx.beginPath();
      ctx.arc(x, y, 14, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(x, y, 21, 0, Math.PI * 2);
      ctx.strokeStyle = `hsla(${hue}, 100%, 78%, 0.45)`;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  _tracePolyline(ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
  }

  _drawShockwaves(ctx, shockwaves) {
    if (!shockwaves.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const sw of shockwaves) {
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
      ctx.strokeStyle = `hsla(${sw.hue}, 95%, 84%, ${sw.alpha.toFixed(3)})`;
      ctx.lineWidth = sw.lineWidth;
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawParticles(ctx, particles) {
    if (!particles.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of particles) {
      const progress = p.life / p.maxLife;
      const alpha = (1 - progress) * (1 - progress);
      const r = p.size * (1 - progress * 0.45);
      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3.2);
      grad.addColorStop(0, `rgba(255, 255, 255, ${alpha.toFixed(3)})`);
      grad.addColorStop(0.35, `hsla(${p.hue}, 100%, 78%, ${(alpha * 0.85).toFixed(3)})`);
      grad.addColorStop(1, `hsla(${p.hue}, 95%, 65%, 0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawCometTrails(ctx, trails, nowMs) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const list of trails.values()) {
      if (list.length < 2) continue;
      for (let i = 1; i < list.length; i++) {
        const prev = list[i - 1];
        const curr = list[i];
        const ageRatio = 1 - Math.min(1, (nowMs - curr.t) / 240);
        const segRatio = i / list.length;
        const alpha = ageRatio * segRatio * 0.72;
        if (alpha <= 0.02) continue;

        const width = 1.1 + segRatio * 3.4;

        // Soft colored aura
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y);
        ctx.lineTo(curr.x, curr.y);
        ctx.strokeStyle = `hsla(${curr.hue}, 98%, 70%, ${(alpha * 0.45).toFixed(3)})`;
        ctx.lineWidth = width * 2.5;
        ctx.stroke();

        // Crisp luminous core ribbon
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y);
        ctx.lineTo(curr.x, curr.y);
        ctx.strokeStyle = `hsla(${curr.hue}, 100%, 88%, ${alpha.toFixed(3)})`;
        ctx.lineWidth = width;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  _drawHandOverlays(ctx, hands, w, h, showSkeleton) {
    if (!hands || !hands.length) return;

    // Optional @yurii17k debug wireframe skeleton
    if (showSkeleton) {
      ctx.save();
      ctx.lineWidth = 1.8;
      for (const hand of hands) {
        const lms = hand.landmarks;
        ctx.strokeStyle = 'rgba(255, 86, 86, 0.78)';
        for (const [a, b] of HAND_CONNECTIONS) {
          ctx.beginPath();
          ctx.moveTo(lms[a].x * w, lms[a].y * h);
          ctx.lineTo(lms[b].x * w, lms[b].y * h);
          ctx.stroke();
        }
        for (let i = 0; i < lms.length; i++) {
          ctx.fillStyle = i === 4 || i === 8 || i === 12 ? '#52ff9a' : '#ffe066';
          ctx.beginPath();
          ctx.arc(lms[i].x * w, lms[i].y * h, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // Jewel-like 5-color fingertip orbs (exact aesthetic of the reel!)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const hand of hands) {
      for (const tip of hand.tips) {
        const r = hand.pinching && (tip.landmark === 4 || tip.landmark === 8 || tip.landmark === 12) ? 10 : 14;
        const grad = ctx.createRadialGradient(tip.x, tip.y, 0, tip.x, tip.y, r);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
        grad.addColorStop(0.28, tip.glow);
        grad.addColorStop(0.62, `hsla(${tip.hue}, 96%, 64%, 0.25)`);
        grad.addColorStop(1, `hsla(${tip.hue}, 96%, 60%, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _drawPointerOrb(ctx, x, y, dragging) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const r = dragging ? 20 : 14;
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    grad.addColorStop(0.32, 'rgba(136, 224, 255, 0.72)');
    grad.addColorStop(1, 'rgba(136, 224, 255, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawSerifLabel(ctx, text, x, y, fontSize, align = 'left', alpha = 0.92) {
    ctx.save();
    ctx.font = `italic 500 ${fontSize}px ${SERIF_FONT}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.82)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  _drawToast(ctx, text, alpha) {
    ctx.save();
    ctx.font = `italic 400 32px ${SERIF_FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
    ctx.shadowBlur = 12;
    ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.92).toFixed(3)})`;
    ctx.fillText(text, 34, 28);
    ctx.restore();
  }

  _drawDebugHud(ctx, w, h, hands, strings, trackingFps, trackerMode) {
    const boxW = 242;
    const boxH = 126;
    const bx = w - boxW - 20;
    const by = h - boxH - 68;

    ctx.save();
    ctx.fillStyle = 'rgba(8, 10, 18, 0.74)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, boxH, 10);
    ctx.fill();
    ctx.stroke();

    ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#a8e6cf';
    ctx.fillText('Hand tracking', bx + 12, by + 22);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.84)';
    const pts = hands.length * 21;
    ctx.fillText(`Hands: ${hands.length}  Points: ${pts}  Strings: ${strings.length}`, bx + 12, by + 44);
    ctx.fillText(`Tracker: ${trackerMode} @ ${trackingFps} fps`, bx + 12, by + 64);

    const pinchStr = hands.map((hd, i) => `H${i + 1}:${hd.pinching ? 'PINCH' : 'open'}`).join('  ') || 'No hands in view';
    ctx.fillStyle = '#d4b8ff';
    ctx.fillText(pinchStr, bx + 12, by + 86);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.fillText('3-finger pinch: thumb + index + middle', bx + 12, by + 108);
    ctx.restore();
  }
}
