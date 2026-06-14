# image-to-scene

Single image → depth-aware 3D parallax, entirely in the browser.

## How it works

1. **Upload** an image (drag-drop or click). It's downscaled to ≤1024px.
2. **Depth Anything V2 (small)** runs client-side in a web worker via transformers.js — WebGPU if available, WASM fallback. First load downloads ~50 MB of model weights (cached afterward).
3. The image + depth map go into a **raw WebGL shader** that displaces UVs per-pixel by `mouse × strength × (depth − focal)`, so near pixels shift more than far ones as you move the mouse.

## Controls

- **depth grouping** — quantizes the depth map into N slabs: from 2 unified layers up to ∞ (continuous, every depth distinct). Hovering or dragging the slider enters *visualization mode*: layers get tinted by hue, edges outlined, and separation exaggerated so you can see exactly how the scene is sliced.
- **parallax** — displacement amplitude.
- **export** — downloads the scene as a self-contained `.html`, `.jsx`, or `.tsx` file. The image, depth map (grayscale PNG), and current settings are baked in as data URLs with a minimal inline WebGL runtime — no model, no dependencies (React only, for the component versions). The React component takes optional `strength` / `layers` / `focal` props defaulting to your settings at export time.

## Run

```bash
npm install
npm run dev
```

## Structure

- `src/lib/depth.worker.ts` — Depth Anything inference worker
- `src/lib/useDepth.ts` — React hook wrapping the worker
- `src/lib/renderer.ts` — WebGL renderer + GLSL (displacement, quantization, layer viz)
- `src/lib/exporter.ts` — standalone HTML/JSX/TSX export generator
- `src/components/Scene.tsx` — upload, pointer tracking, sliders
# image-to-scene
