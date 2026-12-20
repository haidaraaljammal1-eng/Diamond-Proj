import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const snapshotDir = path.join(root, "e2e/salik-monitor.visual.spec.ts-snapshots");
const galleryRoot = path.join(root, "e2e/.salik-gallery-out");
const reviewDir = path.join(galleryRoot, "review");
const outFile = path.join(root, "../../salik-ui-gallery.html");
const minReviewPngBytes = 4_000;
const minBaselinePngBytes = 1_500;


async function pngs(dir) {
  const names = (await readdir(dir)).filter((name) => name.endsWith(".png") && !name.startsWith("."));
  names.sort();
  return names.map((name) => path.join(dir, name));
}

function titleFor(file) {
  return path.basename(file).replace(/-salik-visual-desktop-win32\.png$/, "").replace(/\.png$/, "");
}

async function assertPng(file, minBytes) {
  const info = await stat(file);
  if (info.size < minBytes) {
    throw new Error(`PNG too small (${info.size} bytes): ${file}`);
  }
  const head = await readFile(file, { encoding: null, flag: "r" }).then((buf) => buf.subarray(0, 8));
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!sig.every((byte, i) => head[i] === byte)) {
    throw new Error(`Invalid PNG signature: ${file}`);
  }
}

async function figure(file, minBytes) {
  await assertPng(file, minBytes);
  const buf = await readFile(file);
  const src = `data:image/png;base64,${buf.toString("base64")}`;
  const title = titleFor(file);
  return `<figure id="${title}"><figcaption>${title}</figcaption><img alt="${title}" src="${src}" loading="lazy"></figure>`;
}

await mkdir(reviewDir, { recursive: true });

const snapshots = await pngs(snapshotDir);
const reviews = await pngs(reviewDir);
if (reviews.length === 0) {
  throw new Error("No review PNGs in e2e/.salik-gallery-out/review — run e2e/capture-salik-review.mjs first.");
}
for (const file of snapshots) {
  await assertPng(file, minBaselinePngBytes);
}
for (const file of reviews) {
  await assertPng(file, minReviewPngBytes);
}

const nav = [...snapshots, ...reviews]
  .map((file) => `<a href="#${titleFor(file)}">${titleFor(file)}</a>`)
  .join("");
const snapshotHtml = (await Promise.all(snapshots.map((file) => figure(file, minBaselinePngBytes)))).join(
  "\n",
);
const reviewHtml = (await Promise.all(reviews.map((file) => figure(file, minReviewPngBytes)))).join("\n");

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Salik UI visual approval gallery</title>
  <style>
    :root { color-scheme: light; }
    body { margin: 0; font-family: Georgia, "Times New Roman", serif; background: #f6f1e6; color: #3a2e1b; }
    header { padding: 24px 28px 12px; }
    h1 { margin: 0 0 8px; font-size: 28px; }
    p { margin: 0 0 12px; max-width: 72ch; line-height: 1.45; }
    nav { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 28px 20px; }
    nav a { color: #7a6030; font-size: 12px; }
    section { padding: 0 28px 32px; }
    h2 { font-size: 20px; }
    figure { margin: 0 0 28px; padding: 12px; background: #fffdf8; border: 1px solid #e4d7bc; border-radius: 10px; }
    figcaption { margin-bottom: 8px; font-family: Consolas, monospace; font-size: 13px; }
    img { display: block; max-width: 100%; height: auto; min-height: 48px; background: #fff; }
  </style>
</head>
<body>
  <header>
    <h1>Salik UI visual approval gallery</h1>
    <p>Synthetic ELITE/UNIQUE fixtures only. Open this file directly in Chrome. Review PNGs are written to <code>e2e/.salik-gallery-out/review</code> from a clean directory. Baselines use tall viewports so the full panel is painted.</p>
  </header>
  <nav>${nav}</nav>
  <section>
    <h2>Playwright baselines</h2>
    ${snapshotHtml}
  </section>
  <section>
    <h2>Viewport review</h2>
    ${reviewHtml}
  </section>
</body>
</html>
`;

await writeFile(outFile, html);
console.log(outFile);
console.log(`figures: ${snapshots.length + reviews.length}`);