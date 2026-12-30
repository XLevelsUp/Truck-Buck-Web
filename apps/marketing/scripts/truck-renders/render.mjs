/**
 * Draws the truck pictures in src/assets/trucks from our own 3D models.
 *
 *   node scripts/truck-renders/render.mjs                  every picture, final quality (needs a GPU, ~1 hour)
 *   node scripts/truck-renders/render.mjs mini,lcv 12      two trucks, 12 light samples (a quick draft)
 *   node scripts/truck-renders/render.mjs side/truck-22ft  one side view for the size picker
 *
 * Change a truck's size or shape in specs.mjs, and its surfaces in shader.mjs.
 */
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";

import { chromium } from "@playwright/test";

import { save } from "./frame.mjs";
import { shader } from "./shader.mjs";
import { specs } from "./specs.mjs";

// next/image's own copy of sharp.
const sharp = createRequire(createRequire(import.meta.url).resolve("next/package.json"))("sharp");
const [, , only, samples = "90"] = process.argv;
const out = new URL("../../src/assets/trucks/", import.meta.url).pathname.replace(
  /^\/([A-Z]:)/,
  "$1",
);
const spp = Number(samples);

/** Runs in the page: draws in small tiles so the graphics driver doesn't time out. */
const draw = async ({ src, w, h, spp, cam, c, FL }) => {
  const cv = document.createElement("canvas");
  const g = cv.getContext("webgl2", { powerPreference: "high-performance" });
  if (!g) return { err: "no webgl2" };
  g.getExtension("EXT_color_buffer_float");
  g.getExtension("EXT_float_blend");
  const S = (ty, s) => {
    const o = g.createShader(ty);
    g.shaderSource(o, s);
    g.compileShader(o);
    return o;
  };
  const vs = S(
      g.VERTEX_SHADER,
      "#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}",
    ),
    f = S(g.FRAGMENT_SHADER, src);
  const P = g.createProgram();
  g.attachShader(P, vs);
  g.attachShader(P, f);
  g.linkProgram(P);
  if (!g.getProgramParameter(P, g.LINK_STATUS))
    return { err: g.getShaderInfoLog(f) + g.getProgramInfoLog(P) };
  const tx = g.createTexture();
  g.bindTexture(g.TEXTURE_2D, tx);
  g.texStorage2D(g.TEXTURE_2D, 1, g.RGBA32F, w, h);
  const fb = g.createFramebuffer();
  g.bindFramebuffer(g.FRAMEBUFFER, fb);
  g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, tx, 0);
  g.clearColor(0, 0, 0, 0);
  g.clear(g.COLOR_BUFFER_BIT);
  g.useProgram(P);
  const u = (n) => g.getUniformLocation(P, n);
  g.uniform2f(u("R"), w, h);
  g.uniform3fv(u("CP"), cam);
  g.uniform3fv(u("CT"), c);
  g.uniform1f(u("FL"), FL);
  g.enable(g.BLEND);
  g.blendFunc(g.ONE, g.ONE);
  g.enable(g.SCISSOR_TEST);
  g.viewport(0, 0, w, h);
  const T = 96,
    px = new Float32Array(4);
  for (let s = 0; s < spp; s++) {
    g.uniform1f(u("S"), s);
    for (let y = 0; y < h; y += T)
      for (let x = 0; x < w; x += T) {
        g.scissor(x, y, T, T);
        g.drawArrays(g.TRIANGLES, 0, 3);
        g.readPixels(x, y, 1, 1, g.RGBA, g.FLOAT, px);
      }
    if (g.isContextLost()) return { err: "lost at " + s };
    await new Promise((r) => setTimeout(r));
  }
  const a = new Float32Array(w * h * 4);
  g.readPixels(0, 0, w, h, g.RGBA, g.FLOAT, a);
  const o = new Uint8Array(a.buffer);
  let s = "";
  for (let i = 0; i < o.length; i += 32768)
    s += String.fromCharCode.apply(null, o.subarray(i, i + 32768));
  return { d: btoa(s) };
};

/** Light value → screen value. */
const tm = (x) => {
  x *= 0.78;
  x = x < 0.62 ? x : 0.62 + 0.4 * (1 - Math.exp(-(x - 0.62) / 0.4));
  x = x < 0.2 ? x * (0.72 + 1.4 * x) : x;
  x = Math.min(1, x);
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
};

/** Smooths the ground shadow and the last grain; returns RGBA bytes. */
function clean(a, w, h) {
  const N = w * h,
    G = new Uint8Array(N),
    c = new Float32Array(N * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = ((h - 1 - y) * w + x) * 4,
        j = y * w + x,
        al = a[i + 3] / spp;
      c[j * 4 + 3] = al;
      if (al > 0) for (let q = 0; q < 3; q++) c[j * 4 + q] = a[i + q] / spp / al;
      G[j] =
        al < 1e-6 || (Math.abs(c[j * 4] - 0.012) < 2e-4 && Math.abs(c[j * 4 + 2] - 0.018) < 2e-4)
          ? 1
          : 0;
    }
  const o = new Uint8Array(N * 4),
    R = 6,
    R2 = 2;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const j = y * w + x;
      let r, g, bl, al;
      if (G[j]) {
        let s = 0,
          W = 0;
        for (let v = -R; v <= R; v++)
          for (let u = -R; u <= R; u++) {
            const X = x + u,
              Y = y + v;
            if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
            const k = Y * w + X;
            if (!G[k]) continue;
            const e = Math.exp(-(u * u + v * v) / 18);
            s += c[k * 4 + 3] * e;
            W += e;
          }
        al = s / W;
        al = Math.max(0, (al - 0.03) / 0.97);
        al *= Math.min(1, Math.min(x, w - 1 - x, h - 1 - y) / (w * 0.05));
        r = 0.012;
        g = 0.014;
        bl = 0.018;
      } else {
        al = c[j * 4 + 3];
        const L = [tm(c[j * 4]), tm(c[j * 4 + 1]), tm(c[j * 4 + 2])];
        let S = [0, 0, 0],
          W = 0;
        for (let v = -R2; v <= R2; v++)
          for (let u = -R2; u <= R2; u++) {
            const X = x + u,
              Y = y + v;
            if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
            const k = Y * w + X;
            if (G[k]) continue;
            const m = [tm(c[k * 4]), tm(c[k * 4 + 1]), tm(c[k * 4 + 2])];
            const q = (m[0] - L[0]) ** 2 + (m[1] - L[1]) ** 2 + (m[2] - L[2]) ** 2;
            const e = Math.exp(-(u * u + v * v) / 3 - q / 0.006);
            W += e;
            for (let z = 0; z < 3; z++) S[z] += m[z] * e;
          }
        o[j * 4] = (255 * S[0]) / W;
        o[j * 4 + 1] = (255 * S[1]) / W;
        o[j * 4 + 2] = (255 * S[2]) / W;
        o[j * 4 + 3] = Math.round(255 * Math.min(1, al));
        continue;
      }
      o[j * 4] = 255 * tm(r);
      o[j * 4 + 1] = 255 * tm(g);
      o[j * 4 + 2] = 255 * tm(bl);
      o[j * 4 + 3] = Math.round(255 * al);
    }
  return Buffer.from(o.buffer);
}

/**
 * Side views for the size picker. Every truck is drawn into the same frame at
 * the same scale, seen from far away, with the back of its load in the same
 * place, so the page can lay one ruler under all of them. truck-side.tsx holds
 * the same numbers.
 */
const SIDE = { left: -1, right: 15.6, bottom: -0.45, top: 4.15, distance: 80 };
const pxPerMetre = 100;
const classesOnly = ["mini", "pickup", "lcv", "reefer"];

const jobs = [
  // The home page road: nearly side-on, so the wheels sit level.
  { name: "road", kind: "container-32ft", w: 1500, yaw: 13, pitch: 4 },
  ...Object.keys(specs)
    .filter((kind) => !classesOnly.includes(kind))
    .map((kind) => ({ name: `side/${kind}`, kind, side: SIDE, yaw: 10, pitch: 3 })),
  ...Object.keys(specs).map((kind) => ({ name: kind, kind, w: 1200, yaw: 33, pitch: 7 })),
].filter(({ name }) => !only || only.split(",").includes(name));

await mkdir(`${out}share`, { recursive: true });
await mkdir(`${out}side`, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL ?? "msedge",
  args: [
    `--use-angle=${process.platform === "win32" ? "d3d11" : "default"}`,
    "--ignore-gpu-blocklist",
    "--enable-gpu",
  ],
});
const p = await browser.newPage();
p.setDefaultTimeout(0);
for (const { name, kind, w: width, yaw, pitch, side } of jobs) {
  const t = specs[kind];
  const w = side ? Math.round((side.right - side.left) * pxPerMetre) : width;
  const h = side ? Math.round((side.top - side.bottom) * pxPerMetre) : Math.round(w * 0.62);
  const LEN = t.bl + (t.cabGap ?? t.gap) + t.cab.L;
  const H = Math.max(t.cab.H, t.bf + t.bh) + 0.3;
  const ya = (yaw * Math.PI) / 180;
  const pi = (pitch * Math.PI) / 180;
  const across = LEN * Math.cos(ya) + t.W * Math.sin(ya) + 1.6;
  const tall = (H + LEN * Math.sin(ya) * Math.sin(pi) + 1.6) / 0.62;
  const view = Math.max(across, tall) * 1.1;
  const D = side ? side.distance : Math.max(14, LEN * 2.6);
  const c = side
    ? [(side.left + side.right) / 2 / Math.cos(ya), (side.bottom + side.top) / 2, 0]
    : [LEN / 2, H * 0.44, 0];
  const cam = [
    c[0] + D * Math.sin(ya) * Math.cos(pi),
    c[1] + D * Math.sin(pi),
    D * Math.cos(ya) * Math.cos(pi),
  ];
  const res = await p.evaluate(draw, {
    src: shader(t),
    w,
    h,
    spp,
    cam,
    c,
    FL: D / (side ? side.top - side.bottom : view * 0.62),
  });
  if (res.err) throw new Error(`${name}: ${res.err}`);
  const raw = Buffer.from(res.d, "base64");
  const light = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const png = await sharp(clean(light, w, h), { raw: { width: w, height: h, channels: 4 } })
    .png()
    .toBuffer();
  if (side) {
    await sharp(png).webp({ quality: 86, alphaQuality: 90 }).toFile(`${out}${name}.webp`);
  } else await save(sharp, out, name, png);
  process.stdout.write(`${name}\n`);
}
await browser.close();
