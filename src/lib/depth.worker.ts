/// <reference lib="webworker" />
/**
 * Depth estimation worker.
 * Runs Depth Anything V2 (small) via transformers.js, off the main thread.
 *
 * in:  { type: 'estimate', image: ImageData, id: number }
 * out: { type: 'progress', status: string }
 *      { type: 'depth', id, width, height, data: Uint8ClampedArray } (transferred)
 *      { type: 'error', id, message }
 */
import { pipeline, RawImage, env, type DepthEstimationPipeline } from '@huggingface/transformers';

// Cache model files in the browser between sessions.
env.allowLocalModels = false;
env.useBrowserCache = true;

const MODEL_ID = 'onnx-community/depth-anything-v2-small';

let estimatorPromise: Promise<DepthEstimationPipeline> | null = null;

async function getEstimator(): Promise<DepthEstimationPipeline> {
  if (estimatorPromise) return estimatorPromise;

  estimatorPromise = (async () => {
    const progress_callback = (p: { status: string; file?: string; progress?: number }) => {
      if (p.status === 'progress' && p.file?.endsWith('.onnx') && p.progress != null) {
        self.postMessage({ type: 'progress', status: `downloading model ${p.progress.toFixed(0)}%` });
      }
    };
    // Prefer WebGPU; fall back to WASM.
    try {
      const est = await pipeline('depth-estimation', MODEL_ID, {
        device: 'webgpu',
        progress_callback,
      });
      self.postMessage({ type: 'progress', status: 'model ready (webgpu)' });
      return est;
    } catch {
      const est = await pipeline('depth-estimation', MODEL_ID, {
        device: 'wasm',
        progress_callback,
      });
      self.postMessage({ type: 'progress', status: 'model ready (wasm)' });
      return est;
    }
  })();

  estimatorPromise.catch(() => {
    estimatorPromise = null; // allow retry after failure
  });
  return estimatorPromise;
}

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  if (msg?.type !== 'estimate') return;
  const { image, id } = msg as { image: ImageData; id: number };

  try {
    const estimator = await getEstimator();
    self.postMessage({ type: 'progress', status: 'estimating depth…' });

    const raw = new RawImage(new Uint8ClampedArray(image.data), image.width, image.height, 4);
    const { depth } = (await estimator(raw)) as { depth: RawImage };

    // depth: single-channel RawImage, 0–255, same dims as input.
    // Depth Anything outputs inverse depth: higher value = closer.
    const out = new Uint8ClampedArray(depth.data);
    self.postMessage(
      { type: 'depth', id, width: depth.width, height: depth.height, data: out },
      { transfer: [out.buffer] }
    );
  } catch (err) {
    self.postMessage({ type: 'error', id, message: err instanceof Error ? err.message : String(err) });
  }
};
