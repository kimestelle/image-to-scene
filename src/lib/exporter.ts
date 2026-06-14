/**
 * Exports the current scene as a self-contained file:
 *  - .html  — zero dependencies, open directly in a browser
 *  - .jsx   — plain React component
 *  - .tsx   — typed React component
 *
 * The image and depth map are embedded as data URLs; the minimal WebGL
 * runtime (displacement + layer quantization, no viz mode) is inlined.
 */
import type { DepthResult } from './useDepth';

export type ExportFormat = 'html' | 'jsx' | 'tsx';

export interface ExportParams {
  strength: number;
  layers: number; // 0 = continuous
  focal: number;
}

/* ------------------------------------------------------------------ */
/* Shared runtime template. `__X__` tokens become TS annotations in    */
/* the .tsx export and empty strings everywhere else. No backticks or  */
/* `${` may appear inside — it is embedded verbatim in the output.     */
/* ------------------------------------------------------------------ */
const RUNTIME = `
/** Boots the parallax scene on a canvas. Returns a cleanup function. */
function initParallax(canvas__TC__, imgSrc__TS__, depthSrc__TS__, opts__TO__)__TR__ {
  var glMaybe = canvas.getContext('webgl');
  if (!glMaybe) { return function () {}; }
  var gl = glMaybe;

  var VERT =
    'attribute vec2 aPos;' +
    'varying vec2 vUv;' +
    'void main() {' +
    '  vUv = aPos * 0.5 + 0.5;' +
    '  vUv.y = 1.0 - vUv.y;' +
    '  gl_Position = vec4(aPos, 0.0, 1.0);' +
    '}';
  var FRAG =
    'precision highp float;' +
    'varying vec2 vUv;' +
    'uniform sampler2D uImage;' +
    'uniform sampler2D uDepth;' +
    'uniform vec2 uMouse;' +
    'uniform float uStrength;' +
    'uniform float uLayers;' +
    'uniform float uFocal;' +
    'float q(float d) {' +
    '  if (uLayers < 0.5) return d;' +
    '  float n = max(uLayers, 2.0);' +
    '  return (floor(d * n) + 0.5) / n;' +
    '}' +
    'void main() {' +
    '  float d = q(texture2D(uDepth, vUv).r);' +
    '  vec2 uv = clamp(vUv + uMouse * uStrength * (d - uFocal), 0.001, 0.999);' +
    '  gl_FragColor = vec4(texture2D(uImage, uv).rgb, 1.0);' +
    '}';

  function compile(type__TN__, src__TS__) {
    var s = gl.createShader(type)__B__;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  }
  var prog = gl.createProgram()__B__;
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  gl.useProgram(prog);

  var buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  var loc = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  function makeTexture(unit__TN__) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    var t = gl.createTexture()__B__;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  }
  makeTexture(0);
  makeTexture(1);
  gl.uniform1i(gl.getUniformLocation(prog, 'uImage'), 0);
  gl.uniform1i(gl.getUniformLocation(prog, 'uDepth'), 1);
  gl.uniform1f(gl.getUniformLocation(prog, 'uStrength'), opts.strength);
  gl.uniform1f(gl.getUniformLocation(prog, 'uLayers'), opts.layers);
  gl.uniform1f(gl.getUniformLocation(prog, 'uFocal'), opts.focal);
  var uMouse = gl.getUniformLocation(prog, 'uMouse');

  var raf = 0;
  var mx = 0, my = 0, sx = 0, sy = 0;
  var ready = 0;

  function loop() {
    sx += (mx - sx) * 0.08;
    sy += (my - sy) * 0.08;
    gl.uniform2f(uMouse, sx, sy);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    raf = requestAnimationFrame(loop);
  }

  function load(src__TS__, unit__TN__) {
    var img = new Image();
    img.onload = function () {
      if (unit === 0) {
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        gl.viewport(0, 0, canvas.width, canvas.height);
      }
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      ready += 1;
      if (ready === 2) { loop(); }
    };
    img.src = src;
  }
  load(imgSrc, 0);
  load(depthSrc, 1);

  function onMove(e__TPE__) {
    var r = canvas.getBoundingClientRect();
    var x = ((e.clientX - r.left) / r.width) * 2 - 1;
    var y = ((e.clientY - r.top) / r.height) * 2 - 1;
    mx = -Math.max(-1, Math.min(1, x));
    my = Math.max(-1, Math.min(1, y));
  }
  window.addEventListener('pointermove', onMove);

  return function () {
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', onMove);
  };
}
`.trim();

const TYPED_TOKENS: Record<string, string> = {
  __TC__: ': HTMLCanvasElement',
  __TS__: ': string',
  __TN__: ': number',
  __TO__: ': ParallaxOptions',
  __TR__: ': () => void',
  __TPE__: ': PointerEvent',
  __B__: '!',
};

function runtime(typed: boolean): string {
  let out = RUNTIME;
  for (const [token, annotation] of Object.entries(TYPED_TOKENS)) {
    out = out.split(token).join(typed ? annotation : '');
  }
  return out;
}

/* ------------------------------------------------------------------ */

/** Single-channel depth → grayscale PNG data URL. */
export function depthToDataUrl(depth: DepthResult): string {
  const c = document.createElement('canvas');
  c.width = depth.width;
  c.height = depth.height;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(depth.width, depth.height);
  for (let i = 0; i < depth.width * depth.height; i++) {
    const v = depth.data[i];
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

export function buildExport(
  format: ExportFormat,
  imageSrc: string,
  depthSrc: string,
  p: ExportParams
): { code: string; filename: string } {
  if (format === 'html') {
    return { code: buildHtml(imageSrc, depthSrc, p), filename: 'parallax-scene.html' };
  }
  return {
    code: buildReact(format === 'tsx', imageSrc, depthSrc, p),
    filename: format === 'tsx' ? 'ParallaxScene.tsx' : 'ParallaxScene.jsx',
  };
}

function buildHtml(imageSrc: string, depthSrc: string, p: ExportParams): string {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>parallax scene</title>
<style>
  html, body { margin: 0; height: 100%; background: #0a0a0a; display: grid; place-items: center; }
  canvas { max-width: 100%; max-height: 100vh; display: block; }
</style>
</head>
<body>
<canvas id="scene"></canvas>
<script>
var IMAGE_SRC = '${imageSrc}';
var DEPTH_SRC = '${depthSrc}';

${runtime(false)}

initParallax(document.getElementById('scene'), IMAGE_SRC, DEPTH_SRC, {
  strength: ${p.strength},
  layers: ${p.layers},
  focal: ${p.focal}
});
</script>
</body>
</html>
`;
}

function buildReact(typed: boolean, imageSrc: string, depthSrc: string, p: ExportParams): string {
  const iface = typed
    ? `interface ParallaxOptions { strength: number; layers: number; focal: number }

`
    : '';
  const propsType = typed
    ? ': { strength?: number; layers?: number; focal?: number }'
    : '';
  const refGeneric = typed ? '<HTMLCanvasElement>' : '';

  return `'use client';
// Self-contained parallax scene exported from image-to-scene.
// No dependencies beyond React. Remove the 'use client' directive if you
// are not using the Next.js App Router.
//
// Props: strength (parallax amplitude), layers (0 = continuous depth,
// otherwise the number of depth slabs), focal (depth value that stays still).
import { useEffect, useRef } from 'react';

const IMAGE_SRC = '${imageSrc}';
const DEPTH_SRC = '${depthSrc}';

${iface}${runtime(typed)}

export default function ParallaxScene({
  strength = ${p.strength},
  layers = ${p.layers},
  focal = ${p.focal},
}${propsType}) {
  const canvasRef = useRef${refGeneric}(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    return initParallax(canvas, IMAGE_SRC, DEPTH_SRC, { strength, layers, focal });
  }, [strength, layers, focal]);

  return <canvas ref={canvasRef} style={{ display: 'block', maxWidth: '100%', height: 'auto' }} />;
}
`;
}
