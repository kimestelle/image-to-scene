/**
 * Minimal WebGL parallax renderer.
 * One fullscreen quad; fragment shader displaces UVs by depth × mouse offset,
 * with uniform-controlled depth quantization (layer grouping) and a
 * layer-visualization mode.
 */

const VERT = /* glsl */ `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  vUv.y = 1.0 - vUv.y;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;

uniform sampler2D uImage;
uniform sampler2D uDepth;
uniform vec2  uMouse;     // smoothed, -1..1
uniform float uStrength;  // parallax amplitude in UV units
uniform float uLayers;    // <= 0.5 -> continuous; otherwise layer count (>= 2)
uniform float uViz;       // 0..1 layer visualization amount
uniform float uFocal;     // depth value that stays still (0..1)

float quantize(float d) {
  if (uLayers < 0.5) return d;            // continuous
  float n = max(uLayers, 2.0);
  return (floor(d * n) + 0.5) / n;        // n discrete slabs
}

vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(0.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}

void main() {
  // Depth at the *destination* pixel drives the displacement (cheap reprojection).
  float dRaw = texture2D(uDepth, vUv).r;   // inverse depth: 1 = near
  float d = quantize(dRaw);

  // Visualization exaggerates separation so slabs visibly shear apart.
  float strength = uStrength * (1.0 + uViz * 2.5);
  vec2 offset = uMouse * strength * (d - uFocal);
  vec2 uv = clamp(vUv + offset, 0.001, 0.999);

  vec3 color = texture2D(uImage, uv).rgb;

  if (uViz > 0.001) {
    // Re-sample quantized depth at the displaced position for stable banding.
    float dv = quantize(texture2D(uDepth, uv).r);

    // Distinct hue per slab (or continuous ramp when un-quantized).
    vec3 layerColor = hsv2rgb(vec3(0.66 - dv * 0.66, 0.85, 0.9));

    // Edge lines where the quantized depth jumps between neighbors.
    float edge = 0.0;
    vec2 px = vec2(1.0) / vec2(textureSize_workaround());
    float dx = quantize(texture2D(uDepth, uv + vec2(px.x, 0.0)).r);
    float dy = quantize(texture2D(uDepth, uv + vec2(0.0, px.y)).r);
    edge = step(0.001, abs(dv - dx) + abs(dv - dy));

    vec3 vizColor = mix(color * 0.35 + layerColor * 0.55, vec3(1.0), edge * 0.85);
    color = mix(color, vizColor, uViz);
  }

  gl_FragColor = vec4(color, 1.0);
}
`;

export interface RendererParams {
  strength: number; // 0..~0.08
  layers: number;   // 0 = continuous, else 2..N
  viz: number;      // 0..1
  focal: number;    // 0..1
}

export class ParallaxRenderer {
  private gl: WebGLRenderingContext;
  private program: WebGLProgram;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private imageTex: WebGLTexture;
  private depthTex: WebGLTexture;
  private raf = 0;
  private mouse = { x: 0, y: 0 };
  private smoothed = { x: 0, y: 0 };
  private depthSize = { w: 1, h: 1 };
  private vizSmoothed = 0;
  private disposed = false;

  params: RendererParams = { strength: 0.04, layers: 0, viz: 0, focal: 0.5 };

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl', { antialias: false, depth: false });
    if (!gl) throw new Error('WebGL not supported');
    this.gl = gl;

    this.program = this.buildProgram();
    gl.useProgram(this.program);

    // Fullscreen quad (two triangles as a strip).
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(this.program, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    for (const name of ['uImage', 'uDepth', 'uMouse', 'uStrength', 'uLayers', 'uViz', 'uFocal', 'uDepthPx']) {
      this.uniforms[name] = gl.getUniformLocation(this.program, name);
    }

    this.imageTex = this.makeTexture();
    this.depthTex = this.makeTexture();

    gl.uniform1i(this.uniforms.uImage, 0);
    gl.uniform1i(this.uniforms.uDepth, 1);

    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  private buildProgram(): WebGLProgram {
    const gl = this.gl;
    // GLSL ES 1.0 has no textureSize(); inject depth texel size as a uniform.
    const frag = FRAG.replace(
      'vec2 px = vec2(1.0) / vec2(textureSize_workaround());',
      'vec2 px = uDepthPx;'
    ).replace('void main() {', 'uniform vec2 uDepthPx;\nvoid main() {');

    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(s) ?? 'shader compile failed');
      }
      return s;
    };

    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, frag));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? 'program link failed');
    }
    return program;
  }

  private makeTexture(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  setImage(source: TexImageSource) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  setDepth(data: Uint8ClampedArray, width: number, height: number) {
    const gl = this.gl;
    this.depthSize = { w: width, h: height };
    // Expand single channel to RGBA (LUMINANCE upload paths are flaky across drivers).
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const v = data[i];
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.depthTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
  }

  /** x, y in -1..1 (0,0 = centered). */
  setMouse(x: number, y: number) {
    this.mouse.x = x;
    this.mouse.y = y;
  }

  resize(width: number, height: number, dpr = 1) {
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  private loop() {
    if (this.disposed) return;
    const gl = this.gl;

    // Critically-damped-ish smoothing so the shift glides.
    const k = 0.08;
    this.smoothed.x += (this.mouse.x - this.smoothed.x) * k;
    this.smoothed.y += (this.mouse.y - this.smoothed.y) * k;

    gl.useProgram(this.program);
    gl.uniform2f(this.uniforms.uMouse, this.smoothed.x, this.smoothed.y);
    gl.uniform1f(this.uniforms.uStrength, this.params.strength);
    gl.uniform1f(this.uniforms.uLayers, this.params.layers);
    this.vizSmoothed += (this.params.viz - this.vizSmoothed) * 0.12;
    gl.uniform1f(this.uniforms.uViz, this.vizSmoothed);
    gl.uniform1f(this.uniforms.uFocal, this.params.focal);
    gl.uniform2f(this.uniforms.uDepthPx, 1 / this.depthSize.w, 1 / this.depthSize.h);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.raf = requestAnimationFrame(this.loop);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    const gl = this.gl;
    gl.deleteTexture(this.imageTex);
    gl.deleteTexture(this.depthTex);
    gl.deleteProgram(this.program);
  }
}
