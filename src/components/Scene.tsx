'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ParallaxRenderer } from '@/lib/renderer';
import { useDepth, type DepthResult } from '@/lib/useDepth';
import { buildExport, depthToDataUrl, type ExportFormat } from '@/lib/exporter';
import styles from './Scene.module.css';

const MAX_DIM = 1024; // downscale large uploads before inference/texturing

// Slider domain: 2 … 33, where 33 renders as "∞" (continuous depth, no grouping).
const SLIDER_MIN = 2;
const SLIDER_MAX = 33;

export default function Scene() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<ParallaxRenderer | null>(null);
  const imageAspectRef = useRef(16 / 9);
  const imageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const depthResultRef = useRef<DepthResult | null>(null);

  const { estimate, status } = useDepth();
  const [hasImage, setHasImage] = useState(false);
  const [depthReady, setDepthReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [sliderVal, setSliderVal] = useState(SLIDER_MAX);
  const [strength, setStrength] = useState(0.04);

  // ---- renderer lifecycle ------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current!;
    const renderer = new ParallaxRenderer(canvas);
    rendererRef.current = renderer;

    const fit = () => {
      const el = containerRef.current!;
      const cw = el.clientWidth;
      const ch = el.clientHeight;
      const a = imageAspectRef.current;
      // contain-fit the image aspect inside the container
      let w = cw;
      let h = cw / a;
      if (h > ch) {
        h = ch;
        w = ch * a;
      }
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      renderer.resize(w, h, Math.min(devicePixelRatio, 2));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(containerRef.current!);
    (renderer as ParallaxRenderer & { _fit?: () => void })._fit = fit;

    return () => {
      ro.disconnect();
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  // ---- pointer → parallax ------------------------------------------------
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const x = (e.clientX / innerWidth) * 2 - 1;
      const y = (e.clientY / innerHeight) * 2 - 1;
      // Invert so the scene "looks toward" the cursor; y flipped for GL.
      rendererRef.current?.setMouse(-x, y);
    };
    const onLeave = () => rendererRef.current?.setMouse(0, 0);
    window.addEventListener('pointermove', onMove);
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  // ---- params ------------------------------------------------------------
  useEffect(() => {
    const r = rendererRef.current;
    if (!r) return;
    r.params.layers = sliderVal >= SLIDER_MAX ? 0 : sliderVal; // 0 = continuous
    r.params.strength = strength;
  }, [sliderVal, strength]);

  const setViz = (on: boolean) => {
    const r = rendererRef.current;
    if (r) r.params.viz = on ? 1 : 0;
  };

  // ---- image loading -----------------------------------------------------
  const loadFile = useCallback(
    async (file: File) => {
      if (!file.type.startsWith('image/')) return;
      setBusy(true);
      try {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, MAX_DIM / Math.max(bitmap.width, bitmap.height));
        const w = Math.round(bitmap.width * scale);
        const h = Math.round(bitmap.height * scale);

        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        const ctx = off.getContext('2d')!;
        ctx.drawImage(bitmap, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        bitmap.close();

        imageAspectRef.current = w / h;
        imageCanvasRef.current = off;
        depthResultRef.current = null;
        setDepthReady(false);
        const renderer = rendererRef.current!;
        renderer.setImage(off);
        // Flat depth while the model runs, so the image shows immediately.
        renderer.setDepth(new Uint8ClampedArray(4).fill(128), 2, 2);
        (renderer as ParallaxRenderer & { _fit?: () => void })._fit?.();
        setHasImage(true);

        const depth = await estimate(imageData);
        depthResultRef.current = depth;
        setDepthReady(true);
        rendererRef.current?.setDepth(depth.data, depth.width, depth.height);
      } finally {
        setBusy(false);
      }
    },
    [estimate]
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const file = e.dataTransfer.files[0];
      if (file) void loadFile(file);
    },
    [loadFile]
  );

  // ---- export --------------------------------------------------------
  const exportScene = useCallback(
    (format: ExportFormat) => {
      const img = imageCanvasRef.current;
      const depth = depthResultRef.current;
      if (!img || !depth) return;
      const { code, filename } = buildExport(
        format,
        img.toDataURL('image/jpeg', 0.9),
        depthToDataUrl(depth),
        {
          strength,
          layers: sliderVal >= SLIDER_MAX ? 0 : sliderVal,
          focal: 0.5,
        }
      );
      const blob = new Blob([code], { type: 'text/plain' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      URL.revokeObjectURL(a.href);
    },
    [strength, sliderVal]
  );

  const layerLabel = sliderVal >= SLIDER_MAX ? '∞ (continuous)' : `${sliderVal} layers`;

  return (
    <div
      ref={containerRef}
      className={styles.container}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      <canvas ref={canvasRef} className={styles.canvas} data-visible={hasImage} />

      {!hasImage && (
        <label className={styles.dropzone} data-active={dragOver}>
          <input
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => e.target.files?.[0] && void loadFile(e.target.files[0])}
          />
          <span>drop an image, or click to choose</span>
          <span className={styles.hint}>
            depth is estimated in your browser (Depth Anything V2 · first run downloads ~50 MB)
          </span>
        </label>
      )}

      {hasImage && (
        <div className={styles.controls}>
          <div
            className={styles.sliderGroup}
            onPointerEnter={() => setViz(true)}
            onPointerLeave={() => setViz(false)}
          >
            <label>
              depth grouping <span className={styles.value}>{layerLabel}</span>
            </label>
            <input
              type="range"
              min={SLIDER_MIN}
              max={SLIDER_MAX}
              step={1}
              value={sliderVal}
              onChange={(e) => setSliderVal(Number(e.target.value))}
            />
            <div className={styles.scale}>
              <span>2 — unified slabs</span>
              <span>∞ — every depth its own</span>
            </div>
          </div>

          <div className={styles.sliderGroup}>
            <label>
              parallax <span className={styles.value}>{(strength * 100).toFixed(1)}</span>
            </label>
            <input
              type="range"
              min={0}
              max={0.09}
              step={0.002}
              value={strength}
              onChange={(e) => setStrength(Number(e.target.value))}
            />
          </div>

          <div className={styles.exportGroup}>
            <span className={styles.exportLabel}>export</span>
            <div className={styles.exportButtons}>
              {(['html', 'jsx', 'tsx'] as const).map((f) => (
                <button
                  key={f}
                  className={styles.exportBtn}
                  disabled={!depthReady}
                  title={depthReady ? `download self-contained .${f}` : 'waiting for depth map…'}
                  onClick={() => exportScene(f)}
                >
                  .{f}
                </button>
              ))}
            </div>
          </div>

          <label className={styles.replace}>
            <input
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => e.target.files?.[0] && void loadFile(e.target.files[0])}
            />
            replace image
          </label>
        </div>
      )}

      {(busy || (status !== 'idle' && status !== 'done')) && (
        <div className={styles.status}>{status}</div>
      )}
    </div>
  );
}
