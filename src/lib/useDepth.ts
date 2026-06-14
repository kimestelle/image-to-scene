'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface DepthResult {
  width: number;
  height: number;
  /** Single channel, 0–255. Higher = closer (inverse depth). */
  data: Uint8ClampedArray;
}

export function useDepth() {
  const workerRef = useRef<Worker | null>(null);
  const idRef = useRef(0);
  const resolversRef = useRef(new Map<number, [(d: DepthResult) => void, (e: Error) => void]>());
  const [status, setStatus] = useState<string>('idle');

  useEffect(() => {
    const worker = new Worker(new URL('./depth.worker.ts', import.meta.url));
    workerRef.current = worker;

    worker.onmessage = (e: MessageEvent) => {
      const msg = e.data;
      if (msg.type === 'progress') {
        setStatus(msg.status);
      } else if (msg.type === 'depth') {
        setStatus('done');
        const r = resolversRef.current.get(msg.id);
        r?.[0]({ width: msg.width, height: msg.height, data: msg.data });
        resolversRef.current.delete(msg.id);
      } else if (msg.type === 'error') {
        setStatus(`error: ${msg.message}`);
        const r = resolversRef.current.get(msg.id);
        r?.[1](new Error(msg.message));
        resolversRef.current.delete(msg.id);
      }
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const estimate = useCallback((image: ImageData): Promise<DepthResult> => {
    return new Promise((resolve, reject) => {
      const worker = workerRef.current;
      if (!worker) return reject(new Error('worker not ready'));
      const id = ++idRef.current;
      resolversRef.current.set(id, [resolve, reject]);
      setStatus('starting…');
      worker.postMessage({ type: 'estimate', image, id });
    });
  }, []);

  return { estimate, status };
}
