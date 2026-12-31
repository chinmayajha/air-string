/**
 * Classic Web Worker for Google MediaPipe Hand Landmarker (~30 FPS).
 * Runs off the main UI thread so 60fps canvas rendering and audio stay silky smooth.
 *
 * Uses a classic Worker (not type:"module") because @mediapipe/tasks-vision's
 * FilesetResolver uses importScripts() to load its Emscripten WASM loader.
 * Inside a classic Worker, dynamic import() still loads vision_bundle.mjs cleanly!
 */

let handLandmarker = null;
let lastTimestampMs = 0;
let activeDelegate = 'GPU';
let isInitializing = false;

async function initHandLandmarker(config) {
  if (isInitializing || handLandmarker) return;
  isInitializing = true;

  try {
    const bundleUrl = new URL(config.bundlePath, self.location.href).href;
    const wasmUrl = new URL(config.wasmPath, self.location.href).href;
    const modelUrl = new URL(config.modelPath, self.location.href).href;

    const visionModule = await import(bundleUrl);
    const { FilesetResolver, HandLandmarker } = visionModule;

    const fileset = await FilesetResolver.forVisionTasks(wasmUrl);

    const createWithDelegate = async (delegate) => {
      return await HandLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: modelUrl,
          delegate,
        },
        runningMode: 'VIDEO',
        numHands: config.numHands ?? 2,
        minHandDetectionConfidence: config.minHandDetectionConfidence ?? 0.52,
        minHandPresenceConfidence: config.minHandPresenceConfidence ?? 0.5,
        minTrackingConfidence: config.minTrackingConfidence ?? 0.5,
      });
    };

    // Try GPU first inside Worker; gracefully fall back to CPU if Worker WebGL2 isn't available
    try {
      handLandmarker = await createWithDelegate('GPU');
      activeDelegate = 'GPU';
    } catch (gpuErr) {
      handLandmarker = await createWithDelegate('CPU');
      activeDelegate = 'CPU';
    }

    self.postMessage({
      type: 'ready',
      delegate: activeDelegate,
      mode: 'worker',
    });
  } catch (err) {
    self.postMessage({
      type: 'error',
      message: err?.message || String(err),
      fatal: true,
    });
  } finally {
    isInitializing = false;
  }
}

function processFrame(bitmap, timestampMs) {
  if (!handLandmarker) {
    try { bitmap.close(); } catch (_) {}
    self.postMessage({ type: 'skipped' });
    return;
  }

  // MediaPipe VIDEO mode requires strictly monotonically increasing timestamps
  const ts = Math.max(Math.round(timestampMs), lastTimestampMs + 1);
  lastTimestampMs = ts;

  try {
    const result = handLandmarker.detectForVideo(bitmap, ts);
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
    self.postMessage({
      type: 'results',
      hands,
      timestampMs: ts,
    });
  } catch (err) {
    self.postMessage({
      type: 'error',
      message: err?.message || String(err),
      fatal: false,
    });
  } finally {
    try { bitmap.close(); } catch (_) {}
  }
}

self.onmessage = (event) => {
  const data = event.data;
  if (!data) return;

  if (data.type === 'init') {
    initHandLandmarker(data.config || {});
  } else if (data.type === 'frame') {
    processFrame(data.bitmap, data.timestampMs);
  } else if (data.type === 'dispose') {
    if (handLandmarker) {
      try { handLandmarker.close(); } catch (_) {}
      handLandmarker = null;
    }
    self.close();
  }
};
