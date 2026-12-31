/**
 * HandTrackerClient
 * Manages Google MediaPipe HandLandmarker inside a dedicated Web Worker (~30 FPS)
 * using zero-copy ImageBitmap transfers, with automatic transparent fallback to
 * main-thread HandLandmarker if a browser cannot run MediaPipe inside a Worker.
 */

const ASSET_CONFIG = {
  bundlePath: '../vendor/mediapipe/vision_bundle.mjs',
  wasmPath: '../vendor/mediapipe/wasm',
  modelPath: '../vendor/mediapipe/hand_landmarker.task',
  numHands: 2,
  minHandDetectionConfidence: 0.52,
  minHandPresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
};

export class HandTrackerClient {
  constructor({ onResults, onStatus, targetFps = 30 } = {}) {
    this.onResults = onResults || (() => {});
    this.onStatus = onStatus || (() => {});
    this.targetIntervalMs = 1000 / targetFps;

    this.worker = null;
    this.mainLandmarker = null;
    this.mode = 'none'; // 'worker' | 'main-thread' | 'none'
    this.delegate = null;
    this.ready = false;

    this.inFlight = false;
    this.lastSentMs = 0;
    this.lastMainTs = 0;

    // Live telemetry
    this.fpsCounter = 0;
    this.fpsWindowStart = performance.now();
    this.trackingFps = 0;
  }

  async init() {
    this.onStatus({ state: 'loading', detail: 'Loading MediaPipe hand tracker in Web Worker…' });

    const workerOk = await this._tryInitWorker();
    if (workerOk) return { mode: this.mode, delegate: this.delegate };

    this.onStatus({ state: 'loading', detail: 'Falling back to main-thread MediaPipe tracker…' });
    await this._initMainThread();
    return { mode: this.mode, delegate: this.delegate };
  }

  _tryInitWorker() {
    if (typeof Worker === 'undefined' || typeof createImageBitmap === 'undefined') {
      return Promise.resolve(false);
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        resolve(ok);
      };

      const timeoutId = setTimeout(() => {
        this._teardownWorker();
        finish(false);
      }, 15000);

      try {
        const workerUrl = new URL('./tracker-worker.js', import.meta.url);
        this.worker = new Worker(workerUrl);

        this.worker.onerror = () => {
          if (!this.ready) {
            this._teardownWorker();
            finish(false);
          }
        };

        this.worker.onmessage = (event) => {
          const msg = event.data;
          if (!msg) return;

          if (msg.type === 'ready') {
            this.ready = true;
            this.mode = 'worker';
            this.delegate = msg.delegate;
            this.onStatus({
              state: 'ready',
              mode: 'worker',
              delegate: msg.delegate,
              detail: `Web Worker (${msg.delegate})`,
            });
            finish(true);
            return;
          }

          if (msg.type === 'results') {
            this.inFlight = false;
            this._tickFps();
            this.onResults(msg.hands, msg.timestampMs);
            return;
          }

          if (msg.type === 'skipped') {
            this.inFlight = false;
            return;
          }

          if (msg.type === 'error') {
            this.inFlight = false;
            if (msg.fatal && !this.ready) {
              this._teardownWorker();
              finish(false);
            }
          }
        };

        this.worker.postMessage({
          type: 'init',
          config: ASSET_CONFIG,
        });
      } catch (_) {
        this._teardownWorker();
        finish(false);
      }
    });
  }

  async _initMainThread() {
    const bundleUrl = new URL(ASSET_CONFIG.bundlePath, import.meta.url).href;
    const wasmUrl = new URL(ASSET_CONFIG.wasmPath, import.meta.url).href;
    const modelUrl = new URL(ASSET_CONFIG.modelPath, import.meta.url).href;

    const { FilesetResolver, HandLandmarker } = await import(bundleUrl);
    const fileset = await FilesetResolver.forVisionTasks(wasmUrl);

    const make = async (delegate) =>
      HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: modelUrl, delegate },
        runningMode: 'VIDEO',
        numHands: ASSET_CONFIG.numHands,
        minHandDetectionConfidence: ASSET_CONFIG.minHandDetectionConfidence,
        minHandPresenceConfidence: ASSET_CONFIG.minHandPresenceConfidence,
        minTrackingConfidence: ASSET_CONFIG.minTrackingConfidence,
      });

    try {
      this.mainLandmarker = await make('GPU');
      this.delegate = 'GPU';
    } catch (_) {
      this.mainLandmarker = await make('CPU');
      this.delegate = 'CPU';
    }

    this.mode = 'main-thread';
    this.ready = true;
    this.onStatus({
      state: 'ready',
      mode: 'main-thread',
      delegate: this.delegate,
      detail: `Main thread (${this.delegate})`,
    });
  }

  /**
   * Call from the main RAF loop. Automatically throttles to ~30Hz and applies
   * single-frame backpressure so worker queues never build latency.
   */
  submitVideoFrame(video, nowMs) {
    if (!this.ready || !video || video.readyState < 2 || video.videoWidth === 0) return;
    if (this.inFlight) return;
    if (nowMs - this.lastSentMs < this.targetIntervalMs) return;

    this.lastSentMs = nowMs;

    if (this.mode === 'worker' && this.worker) {
      this.inFlight = true;
      // Downscale slightly for faster tracking without sacrificing 21-point accuracy
      const targetW = Math.min(video.videoWidth, 640);
      const targetH = Math.round((video.videoHeight / video.videoWidth) * targetW);

      createImageBitmap(video, {
        resizeWidth: targetW,
        resizeHeight: targetH,
        resizeQuality: 'low',
      })
        .then((bitmap) => {
          if (!this.worker) {
            bitmap.close();
            this.inFlight = false;
            return;
          }
          this.worker.postMessage(
            { type: 'frame', bitmap, timestampMs: nowMs },
            [bitmap],
          );
        })
        .catch(() => {
          this.inFlight = false;
        });
    } else if (this.mode === 'main-thread' && this.mainLandmarker) {
      const ts = Math.max(Math.round(nowMs), this.lastMainTs + 1);
      this.lastMainTs = ts;
      try {
        const result = this.mainLandmarker.detectForVideo(video, ts);
        const hands = [];
        if (result && result.landmarks) {
          for (let i = 0; i < result.landmarks.length; i++) {
            const handednessObj = result.handednesses?.[i]?.[0];
            hands.push({
              landmarks: result.landmarks[i],
              handedness: handednessObj?.categoryName || (i === 0 ? 'Left' : 'Right'),
              score: handednessObj?.score ?? 1,
            });
          }
        }
        this._tickFps();
        this.onResults(hands, ts);
      } catch (_) {
        // Ignore single-frame errors
      }
    }
  }

  _tickFps() {
    this.fpsCounter++;
    const now = performance.now();
    const dt = now - this.fpsWindowStart;
    if (dt >= 1000) {
      this.trackingFps = Math.round((this.fpsCounter * 1000) / dt);
      this.fpsCounter = 0;
      this.fpsWindowStart = now;
    }
  }

  _teardownWorker() {
    if (this.worker) {
      try { this.worker.terminate(); } catch (_) {}
      this.worker = null;
    }
  }

  dispose() {
    if (this.worker) {
      try { this.worker.postMessage({ type: 'dispose' }); } catch (_) {}
      this._teardownWorker();
    }
    if (this.mainLandmarker) {
      try { this.mainLandmarker.close(); } catch (_) {}
      this.mainLandmarker = null;
    }
    this.ready = false;
    this.mode = 'none';
  }
}
