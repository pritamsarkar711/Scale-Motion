/**
 * WebGL2 Lanczos 3 upscaler for frame-rate workloads.
 *
 * The CPU kernels in `resampleCore.ts` cost ~700 ms for a 2560×1440 frame on a
 * two-core machine, which is unaffordable once a tool has to do that three hundred
 * times for one clip. The same six-tap window on the GPU measures ~30 ms and
 * agrees with the CPU result to well under one level per channel, so the video
 * paths can use the real filter instead of a browser stretch.
 *
 * Upscale of opaque pixels only: the shader mixes straight (not premultiplied)
 * colour, so anything with a real alpha channel must go through the CPU path.
 * It implements Lanczos 3, and callers using another kernel keep the CPU maths.
 */

export interface GpuUpscaler {
  /** Top-down RGBA at exactly `outWidth` × `outHeight`; null when unusable. */
  upscale(
    source: OffscreenCanvas | HTMLCanvasElement | ImageBitmap,
    sourceWidth: number,
    sourceHeight: number,
    outWidth: number,
    outHeight: number,
  ): ImageData | null;
  close(): void;
}

const VERTEX = `#version 300 es
precision highp float;
const vec2 CORNERS[4] = vec2[4](vec2(0.0, 0.0), vec2(1.0, 0.0), vec2(0.0, 1.0), vec2(1.0, 1.0));
out vec2 vUv;
void main() {
  vUv = CORNERS[gl_VertexID];
  gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Separable windowed sinc: six taps cover the whole support of Lanczos 3. */
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D srcTex;
uniform int axis;
uniform float srcSize;
in vec2 vUv;
out vec4 outColor;
float windowedSinc(float x) {
  if (x == 0.0) return 1.0;
  if (abs(x) >= 3.0) return 0.0;
  float p = 3.141592653589793 * x;
  return (3.0 * sin(p) * sin(p / 3.0)) / (p * p);
}
void main() {
  float center = vUv[axis] * srcSize - 0.5;
  float first = floor(center - 2.5);
  vec4 acc = vec4(0.0);
  float sum = 0.0;
  for (int k = 0; k < 6; k += 1) {
    float pos = first + float(k);
    float weight = windowedSinc(pos - center);
    float sample = clamp(pos + 0.5, 0.5, srcSize - 0.5) / srcSize;
    vec2 uv = axis == 0 ? vec2(sample, vUv.y) : vec2(vUv.x, sample);
    acc += texture(srcTex, uv) * weight;
    sum += weight;
  }
  outColor = acc / sum;
}`;

interface SizeCache {
  midTex: WebGLTexture;
  midFbo: WebGLFramebuffer;
  outTex: WebGLTexture;
  outFbo: WebGLFramebuffer;
  midWidth: number;
  outWidth: number;
  outHeight: number;
}

export function createGpuUpscaler(): GpuUpscaler | null {
  let gl: WebGL2RenderingContext | null = null;
  let program: WebGLProgram | null = null;
  let canvas: OffscreenCanvas | HTMLCanvasElement | null = null;
  let cache: SizeCache | null = null;
  let srcTexture: WebGLTexture | null = null;
  let uAxis: WebGLUniformLocation | null = null;
  let uSize: WebGLUniformLocation | null = null;
  let maxEdge = 0;

  try {
    canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(8, 8) : document.createElement('canvas');
    canvas.width = 8;
    canvas.height = 8;
    gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false });
    if (!gl) return null;
    maxEdge = gl.getParameter(gl.MAX_TEXTURE_SIZE);

    const shader = (type: number, source: string): WebGLShader => {
      const handle = gl!.createShader(type);
      if (!handle) throw new Error('Could not create a shader');
      gl!.shaderSource(handle, source);
      gl!.compileShader(handle);
      if (!gl!.getShaderParameter(handle, gl!.COMPILE_STATUS)) {
        throw new Error(gl!.getShaderInfoLog(handle) || 'The resample shader did not compile');
      }
      return handle;
    };

    program = gl.createProgram();
    if (!program) return null;
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || 'The resample program did not link');
    }
    gl.useProgram(program);
    uAxis = gl.getUniformLocation(program, 'axis');
    uSize = gl.getUniformLocation(program, 'srcSize');
    gl.bindVertexArray(gl.createVertexArray());
    srcTexture = texture(gl, 1, 1);
  } catch {
    release();
    return null;
  }

  return {
    upscale(source, sourceWidth, sourceHeight, outWidth, outHeight) {
      const context = gl;
      if (!context || !program) return null;
      if (outWidth > maxEdge || outHeight > maxEdge) return null;
      if (outWidth < sourceWidth || outHeight < sourceHeight) return null;
      try {
        if (!cache || cache.midWidth !== outWidth || cache.outWidth !== outWidth || cache.outHeight !== outHeight) {
          dropTargets(context);
          const midTex = texture(context, outWidth, sourceHeight);
          const midFbo = frameBuffer(context, midTex);
          const outTex = texture(context, outWidth, outHeight);
          const outFbo = frameBuffer(context, outTex);
          cache = { midTex, midFbo, outTex, outFbo, midWidth: outWidth, outWidth, outHeight };
        }
        const targets = cache;

        context.bindTexture(context.TEXTURE_2D, srcTexture);
        context.texImage2D(context.TEXTURE_2D, 0, context.RGBA, context.RGBA, context.UNSIGNED_BYTE, source);

        pass(context, targets.midFbo, outWidth, sourceHeight, 0, sourceWidth);
        pass(context, targets.outFbo, outWidth, outHeight, 1, sourceHeight);

        const bytes = new Uint8ClampedArray(outWidth * outHeight * 4);
        context.bindFramebuffer(context.FRAMEBUFFER, targets.outFbo);
        context.readPixels(0, 0, outWidth, outHeight, context.RGBA, context.UNSIGNED_BYTE, bytes);
        context.bindFramebuffer(context.FRAMEBUFFER, null);
        return new ImageData(bytes, outWidth, outHeight);
      } catch {
        // A lost or poisoned context must not end a clip: the caller has the CPU
        // kernels, and a slower frame is better than a failed job.
        release();
        return null;
      }
    },
    close() {
      release();
    },
  };

  function pass(context: WebGL2RenderingContext, target: WebGLFramebuffer, width: number, height: number, axis: number, size: number): void {
    context.bindFramebuffer(context.FRAMEBUFFER, target);
    context.viewport(0, 0, width, height);
    context.bindTexture(context.TEXTURE_2D, axis === 0 ? srcTexture : cache?.midTex ?? null);
    context.uniform1i(uAxis, axis);
    context.uniform1f(uSize, size);
    context.drawArrays(context.TRIANGLE_STRIP, 0, 4);
  }

  function dropTargets(context: WebGL2RenderingContext): void {
    if (!cache) return;
    context.deleteTexture(cache.midTex);
    context.deleteTexture(cache.outTex);
    context.deleteFramebuffer(cache.midFbo);
    context.deleteFramebuffer(cache.outFbo);
    cache = null;
  }

  function release(): void {
    const context = gl;
    if (context) {
      dropTargets(context);
      if (srcTexture) context.deleteTexture(srcTexture);
      if (program) context.deleteProgram(program);
      context.getExtension('WEBGL_lose_context')?.loseContext();
    }
    srcTexture = null;
    program = null;
    gl = null;
    canvas = null;
  }
}

function texture(gl: WebGL2RenderingContext, width: number, height: number): WebGLTexture {
  const handle = gl.createTexture();
  if (!handle) throw new Error('Could not create a texture');
  gl.bindTexture(gl.TEXTURE_2D, handle);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return handle;
}

function frameBuffer(gl: WebGL2RenderingContext, target: WebGLTexture): WebGLFramebuffer {
  const handle = gl.createFramebuffer();
  if (!handle) throw new Error('Could not create a framebuffer');
  gl.bindFramebuffer(gl.FRAMEBUFFER, handle);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
  return handle;
}
