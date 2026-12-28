// Minimal WebGL2 helpers for a full-screen multi-pass pipeline.
// Convention: every texture is stored "GL-up" (row 0 = bottom of the image).
// Sources are uploaded with UNPACK_FLIP_Y so the whole pipeline stays y-up,
// and the final pass draws straight to the canvas.

export const FULLSCREEN_VS = /* glsl */ `#version 300 es
in vec2 a_pos;
out vec2 vUv;
void main() {
  vUv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

export type Program = {
  program: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation | null>;
};

export type Target = {
  fb: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
};

export class GL {
  readonly gl: WebGL2RenderingContext;
  private vao: WebGLVertexArrayObject;
  private programs = new Map<string, Program>();

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true, // the frame is copied to the compose canvas after drawing
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error("WebGL2 is not available in this browser.");
    this.gl = gl;

    // One oversized triangle covers the viewport.
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  }

  program(key: string, fs: string): Program {
    const cached = this.programs.get(key);
    if (cached) return cached;
    const gl = this.gl;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s);
        gl.deleteShader(s);
        throw new Error(`Shader "${key}" failed to compile: ${log}`);
      }
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, compile(gl.VERTEX_SHADER, FULLSCREEN_VS));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, "a_pos");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error(`Program "${key}" failed to link: ${gl.getProgramInfoLog(p)}`);
    }
    const prog = { program: p, uniforms: new Map() };
    this.programs.set(key, prog);
    return prog;
  }

  private loc(p: Program, name: string) {
    if (!p.uniforms.has(name)) p.uniforms.set(name, this.gl.getUniformLocation(p.program, name));
    return p.uniforms.get(name)!;
  }

  /** Set uniforms by JS type: number → float, [n,n] → vec2 … , {i: n} → int, Float32Array → float array. */
  setUniforms(p: Program, u: Record<string, UniformValue>) {
    const gl = this.gl;
    for (const [name, v] of Object.entries(u)) {
      const l = this.loc(p, name);
      if (l === null) continue;
      if (typeof v === "number") gl.uniform1f(l, v);
      else if (v instanceof Float32Array) gl.uniform4fv(l, v);
      else if (v instanceof Int32Array) gl.uniform1iv(l, v);
      else if (Array.isArray(v)) {
        if (v.length === 2) gl.uniform2f(l, v[0], v[1]);
        else if (v.length === 3) gl.uniform3f(l, v[0], v[1], v[2]);
        else gl.uniform4f(l, v[0], v[1], v[2], v[3]);
      } else gl.uniform1i(l, v.i);
    }
  }

  texture(filter: "linear" | "nearest" = "linear"): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    const f = filter === "linear" ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    // 1×1 placeholder so sampling an unfilled texture is defined.
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    return t;
  }

  /** Upload an image-like source, flipped so row 0 is the bottom. */
  upload(tex: WebGLTexture, src: TexImageSource, premultiply = false) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    if (premultiply) gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (premultiply) gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }

  /** Upload a single-channel byte mask given top-down rows; flipped to y-up. */
  uploadMask(tex: WebGLTexture, data: Uint8Array, w: number, h: number) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    // UNPACK_FLIP_Y is ignored for typed arrays, so flip rows ourselves.
    const flipped = new Uint8Array(data.length);
    for (let y = 0; y < h; y++) flipped.set(data.subarray(y * w, y * w + w), (h - 1 - y) * w);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, flipped);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }

  target(w: number, h: number, prev?: Target): Target {
    if (prev && prev.w === w && prev.h === h) return prev;
    const gl = this.gl;
    if (prev) {
      gl.deleteFramebuffer(prev.fb);
      gl.deleteTexture(prev.tex);
    }
    const tex = this.texture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, tex, w, h };
  }

  /** Run a fragment program into `out` (or the canvas when null). Textures bind to units in order. */
  draw(p: Program, out: Target | null, textures: Record<string, WebGLTexture>, uniforms: Record<string, UniformValue>) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fb : null);
    gl.viewport(0, 0, out ? out.w : gl.drawingBufferWidth, out ? out.h : gl.drawingBufferHeight);
    gl.useProgram(p.program);
    let unit = 0;
    for (const [name, tex] of Object.entries(textures)) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      const l = this.loc(p, name);
      if (l !== null) gl.uniform1i(l, unit);
      unit++;
    }
    this.setUniforms(p, uniforms);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

export type UniformValue = number | number[] | Float32Array | Int32Array | { i: number };
