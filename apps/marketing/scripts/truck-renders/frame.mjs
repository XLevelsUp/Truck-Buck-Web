/** How much of the 4:3 frame's width each truck fills: small trucks look smaller. */
const fill = {
  mini: 0.66,
  pickup: 0.74,
  lcv: 0.78,
  reefer: 0.84,
  "open-19ft": 0.82,
  "mcv-20ft": 0.84,
  "truck-22ft": 0.86,
  "truck-24ft": 0.88,
  "open-10-tyre": 0.86,
  "open-12-tyre": 0.88,
  "open-14-tyre": 0.91,
  "open-16-tyre": 0.93,
  "container-32ft-sxl": 0.92,
  "container-32ft": 0.92,
  "trailer-40ft": 0.95,
};

/** Crops a render around the truck and writes the website and share-image files. */
export async function save(sharp, out, name, png) {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  let [x0, x1, y0, y1] = [info.width, 0, info.height, 0];
  for (let y = 0; y < info.height; y++)
    for (let x = 0; x < info.width; x++)
      if (data[(y * info.width + x) * 4 + 3] > 250) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  const road = name === "road";
  const w = Math.round((x1 - x0) / (road ? 0.94 : fill[name]));
  const h = road ? Math.round((y1 - y0) * 1.1) : Math.round(w * 0.75);
  const left = Math.round((x0 + x1 - w) / 2);
  const top = road ? y0 - 4 : Math.round((y0 + y1 - h) / 2);
  const pad = 600; // Room to crop past the render's own edge.
  const wide = await sharp(png)
    .extend({
      top: pad,
      bottom: pad,
      left: pad,
      right: pad,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();
  const cut = await sharp(wide)
    .extract({ left: left + pad, top: top + pad, width: w, height: h })
    .raw()
    .toBuffer();
  // Fade the shadow (never the truck) out before the frame's edge, so it isn't cut off.
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (cut[i] > 45 || cut[i + 3] > 250) continue;
      const edge = Math.min(x, w - 1 - x, road ? w : h - 1 - y) / (w * 0.09);
      if (edge < 1) cut[i + 3] = Math.round(cut[i + 3] * edge * edge * (3 - 2 * edge));
    }
  const framed = await sharp(cut, { raw: { width: w, height: h, channels: 4 } })
    .png()
    .toBuffer();
  await sharp(framed)
    .resize({ width: 1000 })
    .webp({ quality: 86, alphaQuality: 90 })
    .toFile(`${out}${name}.webp`);
  if (!road)
    await sharp(framed)
      .resize({ width: 660 })
      .png({ palette: true, quality: 90 })
      .toFile(`${out}share/${name}.png`);
}
