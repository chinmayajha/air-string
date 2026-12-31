# Air String

Play glowing strings of light in mid-air using your webcam and hands — built with plain JavaScript, Google MediaPipe Hand Landmarker (in a Web Worker), HTML5 Canvas, and the Web Audio API with real Salamander Grand Piano recordings.

**Live demo:** https://chinmayajha.github.io/air-string/

## Run locally

```bash
node server.mjs
```

Open `http://localhost:8765` (or serve over HTTPS for remote webcam access).

## Controls

- **3-finger pinch (both hands):** Pinch thumb, index, and middle finger together and pull apart to draw a string of light. Release to lock it in mid-air.
- **Sweep any fingertip across a string:** Plucks the note; crossing speed sets volume and brightness.
- **3-finger pinch on a string endpoint:** Drag to stretch, shorten, or re-angle a string — stretching a ringing string bends its pitch live. Shrink endpoints together to remove the string.
- **Mouse / Touch fallback:** Drag empty air to draw, sweep cursor across strings to pluck, drag an endpoint while ringing to bend pitch, right-click a string to remove.
- **Shortcuts:** `P` Reel 8-string layout · `Space` Arpeggio · `Z` Undo · `C` Clear · `D` Hand skeleton & telemetry · `M` Mute · `F` Fullscreen.

## Attribution

- Piano samples: Salamander Grand Piano by Alexander Holm (CC-BY 3.0), sourced via Tone.js audio repository.
- Hand tracking: Google MediaPipe Hand Landmarker (`@mediapipe/tasks-vision`).
