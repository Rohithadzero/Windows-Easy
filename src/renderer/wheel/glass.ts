// WebGL2 liquid-glass renderer for the two-level wheel:
//   hub · inner compass ring (groups) · outer ring (the chosen group's options)
// The outer ring pours out of the inner one, and each ring carries its own
// metaball water droplet that magnifies what's under it.

const VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`

const FRAG = `#version 300 es
precision highp float;
out vec4 outColor;

uniform vec2 uRes;
uniform float uDpr;
uniform float uS;
uniform sampler2D uBg;
uniform float uHasBg;
uniform sampler2D uAtlas;
uniform sampler2D uAtlasPrev;
uniform float uAtlasMix;
uniform float uOpen;
uniform float uFade;
uniform float uRHub;
uniform float uRIn;
uniform float uHalfIn;
uniform float uROut;
uniform float uHalfOut;
uniform float uOuter;
uniform vec3 uBlobsIn[3];
uniform vec3 uBlobsOut[3];
uniform float uInDrop;
uniform float uOutDrop;
uniform vec3 uParts[16];
uniform vec4 uRip[6];
uniform float uGoo;
uniform float uDark;

const float PI = 3.14159265;

float wrapA(float a) { return mod(a + PI, 2.0 * PI) - PI; }
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
float ellipse(vec2 q, vec2 ab) {
  float k0 = length(q / ab);
  float k1 = length(q / (ab * ab));
  return k0 * (k0 - 1.0) / max(k1, 1e-4);
}
// blobs live in polar space so they bend along their ring when they stretch
float blob(vec2 p, vec3 b, float rMid) {
  vec2 q = vec2(wrapA(atan(p.y, p.x) - b.x) * rMid, length(p) - rMid);
  return ellipse(q, b.yz);
}
float outerR() { return mix(uRIn, uROut, uOuter); }
float outerHalf() { return mix(uHalfIn * 0.55, uHalfOut, uOuter); }

float dropField(vec2 p) {
  float d = 1e4;
  if (uInDrop > 0.01) {
    float di = blob(p, uBlobsIn[0] * vec3(1.0, uInDrop, uInDrop), uRIn);
    di = smin(di, blob(p, uBlobsIn[1] * vec3(1.0, uInDrop, uInDrop), uRIn), uGoo * 0.8);
    di = smin(di, blob(p, uBlobsIn[2] * vec3(1.0, uInDrop, uInDrop), uRIn), uGoo * 0.8);
    d = di;
  }
  if (uOutDrop > 0.01) {
    float ro = outerR();
    float dO = blob(p, uBlobsOut[0] * vec3(1.0, uOutDrop, uOutDrop), ro);
    dO = smin(dO, blob(p, uBlobsOut[1] * vec3(1.0, uOutDrop, uOutDrop), ro), uGoo);
    dO = smin(dO, blob(p, uBlobsOut[2] * vec3(1.0, uOutDrop, uOutDrop), ro), uGoo);
    d = min(d, dO);
  }
  for (int i = 0; i < 16; i++) {
    vec3 q = uParts[i];
    if (q.z > 0.25) d = smin(d, length(p - q.xy) - q.z, uGoo * 0.7);
  }
  return d;
}
float glassField(vec2 p) {
  float r = length(p);
  float dHub = r - uRHub;
  float dIn = abs(r - uRIn) - uHalfIn;
  float d = dIn;
  if (uOuter > 0.005) {
    float dOut = abs(r - outerR()) - outerHalf();
    // while it pours out, the outer ring stays joined to the inner one by a liquid neck
    d = smin(dIn, dOut, mix(34.0, 1.0, smoothstep(0.0, 1.0, uOuter)));
  }
  return min(d, dHub);
}
vec2 rippleOffset(vec2 p) {
  vec2 off = vec2(0.0);
  for (int i = 0; i < 6; i++) {
    vec4 r = uRip[i];
    if (r.w <= 0.0) continue;
    vec2 d = p - r.xy;
    float dist = length(d);
    float R = r.z * 200.0;
    float w = exp(-pow((dist - R) / 12.0, 2.0)) * r.w * (1.0 - r.z);
    off += (dist > 0.001 ? d / dist : vec2(0.0)) * w * 6.0;
  }
  return off;
}
vec3 bgAt(vec2 p, float chroma) {
  vec2 uv = (p + 0.5 * uS) / uS;
  return vec3(texture(uBg, uv + vec2(chroma, 0.0)).r, texture(uBg, uv).g, texture(uBg, uv - vec2(chroma, 0.0)).b);
}
vec4 atlasAt(vec2 p) {
  vec2 uv = (p + 0.5 * uS) / uS;
  return mix(texture(uAtlasPrev, uv), texture(uAtlas, uv), uAtlasMix);
}

void main() {
  vec2 fc = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
  vec2 p0 = fc - 0.5 * uS;
  float sc = mix(0.66, 1.0, uOpen);
  vec2 p = p0 / sc;
  vec2 rip = rippleOffset(p);
  vec2 L = normalize(vec2(-0.55, -0.85));
  vec3 fallback = mix(vec3(0.95), vec3(0.13), uDark);

  // ---------------- glass
  float dg = glassField(p);
  float aG = smoothstep(0.9, -0.9, dg * sc);
  vec2 e = vec2(0.8, 0.0);
  vec2 nG = normalize(vec2(glassField(p + e.xy) - glassField(p - e.xy), glassField(p + e.yx) - glassField(p - e.yx)) + 1e-5);
  float h = clamp(-dg / 15.0, 0.0, 1.0);
  float slope = 1.0 - sqrt(max(0.0, 1.0 - (1.0 - h) * (1.0 - h)));
  vec2 refr = -nG * slope * 15.0 + rip;
  vec3 base = mix(fallback, bgAt((p + refr) * sc, slope * 0.006 + 0.001), uHasBg);
  vec3 col = mix(base, vec3(1.0), 0.10) * 1.035;
  float lit = dot(nG, L);
  float rim = smoothstep(2.2, 0.0, abs(dg + 1.1));
  col += rim * (0.22 + 0.45 * max(lit, 0.0));
  col += slope * max(lit, 0.0) * 0.3;
  col -= slope * max(-lit, 0.0) * 0.07;
  float gA = aG * mix(0.6, 1.0, uHasBg);
  vec4 C = vec4(col * gA, gA);

  vec4 lab = atlasAt(p + rip * 0.3) * aG * 0.92;
  C = lab + C * (1.0 - lab.a);

  float sh = exp(-max(glassField(p - vec2(0.0, 7.0)), 0.0) / 13.0) * 0.25 * (1.0 - aG);
  C += vec4(0.0, 0.0, 0.0, sh) * (1.0 - C.a);

  // ---------------- water droplets
  vec2 pd = p + rip * 0.25;
  float dd = dropField(pd);
  if (dd < 20.0) {
    float shD = smoothstep(11.0, -6.0, dropField(pd - vec2(2.0, 6.0))) * 0.22;
    C = vec4(C.rgb * (1.0 - shD), C.a + shD * (1.0 - C.a) * 0.6);
  }
  if (dd < 1.5) {
    vec2 nD = normalize(vec2(dropField(pd + e.xy) - dropField(pd - e.xy), dropField(pd + e.yx) - dropField(pd - e.yx)) + 1e-5);
    vec2 ci = vec2(cos(uBlobsIn[0].x), sin(uBlobsIn[0].x)) * uRIn;
    vec2 co = vec2(cos(uBlobsOut[0].x), sin(uBlobsOut[0].x)) * outerR();
    bool useOuter = uOutDrop > 0.01 && (uInDrop <= 0.01 || length(p - co) < length(p - ci));
    vec2 c = useOuter ? co : ci;
    float rad = max(6.0, useOuter ? uBlobsOut[0].z * uOutDrop : uBlobsIn[0].z * uInDrop);
    // lens strength scales with the drop, so small drops never flip what's under them
    float hD = clamp(-dd / (rad * 0.8), 0.0, 1.0);
    float slopeD = 1.0 - sqrt(max(0.0, 1.0 - (1.0 - hD) * (1.0 - hD)));
    vec2 pm = c + (p - c) * 0.84 - nD * slopeD * rad * 0.2;  // lens: magnify + bend at the rim
    vec3 bgD = mix(fallback * 1.02, bgAt(pm * sc, slopeD * 0.013 + 0.002), uHasBg);
    vec3 colD = mix(bgD, vec3(1.0), 0.17);
    vec4 labD = atlasAt(pm);
    colD = labD.rgb + colD * (1.0 - labD.a);
    float darkRim = smoothstep(4.5, 0.0, -dd) * (0.27 + 0.2 * max(dot(nD, L), 0.0));
    colD *= 1.0 - darkRim;
    colD += pow(slopeD, 1.3) * max(dot(nD, -L), 0.0) * 0.5;
    colD += pow(max(dot(nD, L), 0.0), 5.0) * smoothstep(0.05, 0.7, slopeD) * 0.85;
    colD += smoothstep(6.0, 2.2, length(p - (c + L * rad * 0.5))) * 0.9;
    float aD = smoothstep(0.9, -0.9, dd * sc);
    C = vec4(colD * aD, aD) + C * (1.0 - aD);
  }
  outColor = C * uFade;
}`

export interface Frame {
  open: number
  fade: number
  outer: number
  blobsIn: [number, number, number][]
  blobsOut: [number, number, number][]
  inDrop: number
  outDrop: number
  particles: [number, number, number][]
  ripples: { x: number; y: number; age: number; strength: number }[]
  atlasMix: number
  hasBg: number
  dark: number
}

export interface Geometry {
  rHub: number
  rIn: number
  halfIn: number
  rOut: number
  halfOut: number
}

export const geometry = (S: number): Geometry => ({ rHub: S * 0.092, rIn: S * 0.183, halfIn: S * 0.064, rOut: S * 0.36, halfOut: S * 0.08 })

const UNIFORMS = [
  'uRes', 'uDpr', 'uS', 'uBg', 'uHasBg', 'uAtlas', 'uAtlasPrev', 'uAtlasMix', 'uOpen', 'uFade', 'uRHub', 'uRIn', 'uHalfIn', 'uROut', 'uHalfOut',
  'uOuter', 'uBlobsIn', 'uBlobsOut', 'uInDrop', 'uOutDrop', 'uParts', 'uRip', 'uGoo', 'uDark'
]

export class GlassRenderer {
  private gl: WebGL2RenderingContext
  private prog: WebGLProgram
  private u: Record<string, WebGLUniformLocation | null> = {}
  private texBg: WebGLTexture
  private texAtlas: WebGLTexture
  private texPrev: WebGLTexture
  private dpr = 1
  readonly geo: Geometry

  constructor(
    private canvas: HTMLCanvasElement,
    readonly S: number
  ) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false })
    if (!gl) throw new Error('WebGL2 unavailable')
    this.gl = gl
    this.geo = geometry(S)
    this.prog = this.link()
    gl.useProgram(this.prog)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const loc = gl.getAttribLocation(this.prog, 'aPos')
    gl.enableVertexAttribArray(loc)
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
    for (const n of UNIFORMS) this.u[n] = gl.getUniformLocation(this.prog, n)
    this.texBg = this.makeTex(0)
    this.texAtlas = this.makeTex(1)
    this.texPrev = this.makeTex(2)
    gl.uniform1i(this.u.uBg, 0)
    gl.uniform1i(this.u.uAtlas, 1)
    gl.uniform1i(this.u.uAtlasPrev, 2)
    this.resize()
  }

  private link() {
    const gl = this.gl
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, src)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader error')
      return s
    }
    const p = gl.createProgram()!
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT))
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAG))
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link error')
    return p
  }

  private makeTex(unit: number) {
    const gl = this.gl
    const t = gl.createTexture()!
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]))
    return t
  }

  resize() {
    this.dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 2.5))
    const px = Math.round(this.S * this.dpr)
    this.canvas.width = px
    this.canvas.height = px
    this.canvas.style.width = `${this.S}px`
    this.canvas.style.height = `${this.S}px`
    this.gl.viewport(0, 0, px, px)
  }

  get pixelRatio() {
    return this.dpr
  }

  private upload(unit: number, tex: WebGLTexture, src: TexImageSource) {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src)
  }

  /** Backdrop is pre-blurred on a 2D canvas (frosted glass), then uploaded. */
  setBackdrop(img: HTMLImageElement) {
    const c = document.createElement('canvas')
    const scale = 0.5
    c.width = Math.round(this.S * this.dpr * scale)
    c.height = c.width
    const ctx = c.getContext('2d')!
    ctx.filter = `blur(${Math.round(9 * this.dpr * scale)}px) saturate(160%) brightness(1.04)`
    const m = 24
    ctx.drawImage(img, -m, -m, c.width + 2 * m, c.height + 2 * m)
    this.upload(0, this.texBg, c)
  }

  setAtlas(next: HTMLCanvasElement, prev?: HTMLCanvasElement) {
    if (prev) this.upload(2, this.texPrev, prev)
    this.upload(1, this.texAtlas, next)
  }

  render(f: Frame) {
    const gl = this.gl
    const u = this.u
    const g = this.geo
    gl.useProgram(this.prog)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.texBg)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.texAtlas)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.texPrev)
    gl.uniform2f(u.uRes, this.canvas.width, this.canvas.height)
    gl.uniform1f(u.uDpr, this.dpr)
    gl.uniform1f(u.uS, this.S)
    gl.uniform1f(u.uHasBg, f.hasBg)
    gl.uniform1f(u.uAtlasMix, f.atlasMix)
    gl.uniform1f(u.uOpen, f.open)
    gl.uniform1f(u.uFade, f.fade)
    gl.uniform1f(u.uRHub, g.rHub)
    gl.uniform1f(u.uRIn, g.rIn)
    gl.uniform1f(u.uHalfIn, g.halfIn)
    gl.uniform1f(u.uROut, g.rOut)
    gl.uniform1f(u.uHalfOut, g.halfOut)
    gl.uniform1f(u.uOuter, f.outer)
    gl.uniform3fv(u.uBlobsIn, f.blobsIn.flat())
    gl.uniform3fv(u.uBlobsOut, f.blobsOut.flat())
    gl.uniform1f(u.uInDrop, f.inDrop)
    gl.uniform1f(u.uOutDrop, f.outDrop)
    gl.uniform1f(u.uGoo, 14)
    gl.uniform1f(u.uDark, f.dark)
    const parts = new Float32Array(16 * 3)
    f.particles.slice(-16).forEach((p, i) => parts.set(p, i * 3))
    gl.uniform3fv(u.uParts, parts)
    const rips = new Float32Array(6 * 4)
    f.ripples.slice(-6).forEach((r, i) => rips.set([r.x, r.y, r.age, r.strength], i * 4))
    gl.uniform4fv(u.uRip, rips)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
}
