import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const afterDir = path.join(root, "e2e/.phase10-gallery-out");
const beforeDir = path.join(root, "e2e/salik-monitor.visual.spec.ts-snapshots");
const outFile = path.join(root, "..", "..", "diamond-integrations-phase10-2-gallery.html");

async function embed(file) {
  const buf = await readFile(file);
  return `data:image/png;base64,${buf.toString("base64")}`;
}

const labels = {
  shell: "Workspace shells (no OTP)",
  sync: "Synchronization scenarios",
  txn: "Transactions and tooling",
  tars: "TARS session panel",
  settings: "Account settings",
  mobile: "Mobile cards",
};

function sectionOf(name) {
  if (name.includes("settings-drawer")) return "settings";
  if (name.includes("mobile-cards") || name.match(/-(360|390)-/)) return "mobile";
  if (name.includes("tars-")) return "tars";
  if (
    name.includes("partial") ||
    name.includes("stale") ||
    name.includes("verified-empty") ||
    name.includes("failed-sync")
  )
    return "sync";
  if (
    name.includes("parking") ||
    name.includes("trips") ||
    name.includes("pending-deadlines") ||
    name.includes("columns") ||
    name.includes("filters") ||
    name.includes("pagination")
  )
    return "txn";
  return "shell";
}

const pngs = (await readdir(afterDir)).filter((f) => f.endsWith(".png")).sort();
const cards = [];
for (const file of pngs) {
  cards.push({
    file,
    section: sectionOf(file),
    src: await embed(path.join(afterDir, file)),
  });
}

const beforeShots = [
  "salik-en-desktop-elite-pending-salik-visual-desktop-win32.png",
  "salik-ar-desktop-elite-pending-salik-visual-desktop-win32.png",
];
const beforeCards = [];
for (const file of beforeShots) {
  const filePath = path.join(beforeDir, file);
  try {
    beforeCards.push({ file, src: await embed(filePath) });
  } catch {
    /* optional baselines */
  }
}

function sectionHtml(id, title) {
  const items = cards.filter((c) => c.section === id);
  if (!items.length) return "";
  return `<section id="${id}"><h2>${title}</h2><div class="grid">${items
    .map((c) => `<figure><img alt="${c.file}" src="${c.src}" loading="lazy" /><figcaption>${c.file.replace(".png", "")}</figcaption></figure>`)
    .join("\n")}</div></section>`;
}

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Diamond Salik &amp; TARS · Phase 10.1 gallery</title>
  <style>
    :root { --pearl:#faf8f2; --ink:#3b3328; --gold:#c9a15c; --line:#e6dcc8; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "IBM Plex Sans Arabic", "Segoe UI", sans-serif; background: var(--pearl); color: var(--ink); }
    header { padding: 20px 24px 10px; border-bottom: 1px solid var(--line); }
    h1 { margin: 0 0 6px; font-weight: 500; font-size: 1.35rem; }
  .note { margin: 6px 0; color: #6d6254; max-width: 72ch; font-size: 14px; line-height: 1.55; }
    nav { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 24px; background: rgba(250,248,242,.94); backdrop-filter: blur(8px); border-bottom: 1px solid var(--line); }
    nav a { border: 1px solid var(--gold); background: #fff; color: #785526; border-radius: 8px; padding: 7px 11px; font-size: 13px; text-decoration: none; }
    main { padding: 12px 24px 48px; display: grid; gap: 28px; }
    h2 { margin: 0 0 10px; font-size: 1.05rem; font-weight: 600; }
    .grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); }
    figure { margin: 0; background: #fff; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
    figcaption { padding: 8px 10px; font-size: 12px; color: #5f5447; word-break: break-word; }
    img { display: block; width: 100%; height: auto; background: #fff; }
    .compare { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    @media (max-width: 900px) { .compare { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <header>
    <h1>Salik &amp; TARS integrations · Phase 10.2</h1>
    <p class="note">Synthetic ERP snapshots only. Primary shells use sessions without OTP. Separate shots cover OTP, partial sync, stale data, TARS failures, and account settings.</p>
    <p class="note" dir="rtl">لقطات تركيبية من النظام فقط. الواجهة الأساسية بلا OTP. سيناريوهات منفصلة للمزامنة الجزئية، البيانات القديمة، تارس، وإعدادات الحساب.</p>
  </header>
  <nav>
    ${Object.entries(labels)
      .map(([id, title]) => `<a href="#${id}">${title}</a>`)
      .join("")}
    <a href="#compare">Before / after</a>
  </nav>
  <main>
    ${Object.entries(labels)
      .map(([id, title]) => sectionHtml(id, title))
      .join("\n")}
    <section id="compare">
      <h2>Before / after (legacy baselines)</h2>
      ${
        beforeCards.length
          ? `<div class="compare">${beforeCards
              .map(
                (c) =>
                  `<figure><img alt="${c.file}" src="${c.src}" /><figcaption>${c.file}</figcaption></figure>`,
              )
              .join("")}${
              cards.find((c) => c.file === "en-1440-salik-viewport.png")
                ? `<figure><img alt="Phase 10.1 viewport" src="${cards.find((c) => c.file === "en-1440-salik-viewport.png").src}" /><figcaption>Phase 10.1 · EN 1440 viewport</figcaption></figure>`
                : ""
            }</div>`
          : "<p class=\"note\">Legacy baselines not found in e2e snapshots.</p>"
      }
    </section>
  </main>
</body>
</html>
`;

await writeFile(outFile, html);
console.log(outFile);