import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const afterDir = path.join(root, "e2e/.phase10-gallery-out");
const beforeDir = path.join(root, "e2e/salik-monitor.visual.spec.ts-snapshots");
const outFile = path.join(root, "..", "..", "diamond-integrations-phase10-gallery.html");

async function embed(file) {
  const buf = await readFile(file);
  return `data:image/png;base64,${buf.toString("base64")}`;
}

const afterShots = [
  ["en-1440-salik-shell.png", "EN desktop 1440 · Salik shell", "سطح المكتب 1440 · سالك"],
  ["ar-1440-salik-shell.png", "AR desktop 1440 · Salik shell", "سطح المكتب 1440 · سالك عربي"],
  ["en-1920-salik-shell.png", "EN desktop 1920 · Salik shell", "سطح المكتب 1920 · سالك"],
  ["en-360-salik-shell.png", "EN mobile 360 · Salik shell", "الجوال 360 · سالك"],
  ["en-390-salik-shell.png", "EN mobile 390 · Salik shell", "الجوال 390 · سالك"],
  ["ar-390-salik-shell.png", "AR mobile 390 · Salik shell", "الجوال 390 · سالك عربي"],
  ["en-768-salik-shell.png", "EN tablet 768 · Salik shell", "الجهاز اللوحي 768 · سالك"],
  ["en-1024-salik-shell.png", "EN 1024 · Salik shell", "1024 · سالك"],
  ["en-1366-salik-shell.png", "EN 1366 · Salik shell", "1366 · سالك"],
  ["ar-360-salik-shell.png", "AR mobile 360 · Salik shell", "الجوال 360 · سالك عربي"],
  ["ar-768-salik-shell.png", "AR tablet 768 · Salik shell", "الجهاز اللوحي 768 · سالك عربي"],
  ["ar-1024-salik-shell.png", "AR 1024 · Salik shell", "1024 · سالك عربي"],
  ["ar-1366-salik-shell.png", "AR 1366 · Salik shell", "1366 · سالك عربي"],
  ["ar-1920-salik-shell.png", "AR 1920 · Salik shell", "1920 · سالك عربي"],
  ["en-1440-tars-elite.png", "EN · TARS authenticated", "تارس · جلسة مسجّلة"],
  ["en-1440-tars-unique-otp.png", "EN · TARS OTP pending", "تارس · بانتظار OTP"],
  ["en-1440-settings-drawer.png", "EN · Account settings drawer", "درج إعدادات الحساب"],
  ["ar-390-tars.png", "AR mobile · TARS", "الجوال · تارس عربي"],
];

const beforeShots = [
  ["salik-en-desktop-elite-pending-salik-visual-desktop-win32.png", "Before · EN desktop ELITE pending"],
  ["salik-ar-desktop-elite-pending-salik-visual-desktop-win32.png", "Before · AR desktop ELITE pending"],
  ["salik-en-mobile-elite-pending-salik-visual-desktop-win32.png", "Before · EN mobile ELITE pending"],
  ["salik-ar-mobile-elite-pending-salik-visual-desktop-win32.png", "Before · AR mobile ELITE pending"],
];

const afterCards = [];
for (const [file, en, ar] of afterShots) {
  afterCards.push({ file, en, ar, src: await embed(path.join(afterDir, file)) });
}
const beforeCards = [];
for (const [file, title] of beforeShots) {
  beforeCards.push({ file, title, src: await embed(path.join(beforeDir, file)) });
}

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Diamond integrations Phase 10 gallery</title>
  <style>
    :root { --pearl:#faf8f2; --ink:#3b3328; --gold:#c9a15c; --line:#e6dcc8; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "IBM Plex Sans Arabic", "Segoe UI", sans-serif; background: var(--pearl); color: var(--ink); }
    header { padding: 24px 28px 12px; border-bottom: 1px solid var(--line); }
    h1 { margin: 0 0 8px; font-weight: 500; }
    nav { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px 28px; }
    nav button, nav a { border: 1px solid var(--gold); background: #fff; color: #785526; border-radius: 8px; padding: 8px 12px; cursor: pointer; text-decoration: none; }
    nav button.active { background: #2f2a24; color: #f6e7c1; }
    main { padding: 8px 28px 40px; }
    section { display: none; }
    section.active { display: block; }
    .grid { display: grid; gap: 18px; }
    figure { margin: 0; background: #fff; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
    figcaption { padding: 10px 12px; font-size: 14px; }
    img { display: block; width: 100%; height: auto; background: #fff; }
    .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    @media (max-width: 900px) { .pair { grid-template-columns: 1fr; } }
    .note { color: #6d6254; max-width: 70ch; }
  </style>
</head>
<body>
  <header>
    <h1>Salik and TARS · Phase 10 gallery</h1>
    <p class="note">Synthetic fixtures only. No live portal screenshots, credentials, or customer records. Open this file directly in Chrome.</p>
    <p class="note" dir="rtl">لقطات تركيبية فقط. بلا بوابات حقيقية أو بيانات دخول أو سجلات عملاء. يمكن فتح الملف مباشرة في Chrome.</p>
  </header>
  <nav>
    <button class="active" data-tab="after-en">After · English</button>
    <button data-tab="after-ar">بعد · العربية</button>
    <button data-tab="compare">Before / after · قبل / بعد</button>
    <button data-tab="mobile">Desktop / mobile · سطح المكتب / الجوال</button>
  </nav>
  <main>
    <section id="after-en" class="active">
      <div class="grid">
        ${afterCards.map((card) => `<figure><img alt="${card.en}" src="${card.src}" /><figcaption>${card.en}</figcaption></figure>`).join("\n")}
      </div>
    </section>
    <section id="after-ar" dir="rtl">
      <div class="grid">
        ${afterCards.map((card) => `<figure><img alt="${card.ar}" src="${card.src}" /><figcaption>${card.ar}</figcaption></figure>`).join("\n")}
      </div>
    </section>
    <section id="compare">
      <div class="pair">
        <figure><img alt="Before EN desktop" src="${beforeCards[0].src}" /><figcaption>${beforeCards[0].title}</figcaption></figure>
        <figure><img alt="After EN desktop" src="${afterCards[0].src}" /><figcaption>After · EN desktop 1440 Salik shell</figcaption></figure>
      </div>
      <div class="pair" style="margin-top:18px">
        <figure><img alt="Before AR desktop" src="${beforeCards[1].src}" /><figcaption>${beforeCards[1].title}</figcaption></figure>
        <figure><img alt="After AR desktop" src="${afterCards[1].src}" /><figcaption>After · AR desktop 1440 Salik shell</figcaption></figure>
      </div>
      <div class="pair" style="margin-top:18px">
        <figure><img alt="Before EN mobile" src="${beforeCards[2].src}" /><figcaption>${beforeCards[2].title}</figcaption></figure>
        <figure><img alt="After EN mobile" src="${afterCards.find((c) => c.file === "en-390-salik-shell.png").src}" /><figcaption>After · EN mobile 390 Salik shell</figcaption></figure>
      </div>
    </section>
    <section id="mobile">
      <div class="pair">
        <figure><img alt="EN 1440" src="${afterCards[0].src}" /><figcaption>EN 1440</figcaption></figure>
        <figure><img alt="EN 390" src="${afterCards.find((c) => c.file === "en-390-salik-shell.png").src}" /><figcaption>EN 390</figcaption></figure>
      </div>
      <div class="pair" style="margin-top:18px">
        <figure><img alt="AR 1440" src="${afterCards[1].src}" /><figcaption>AR 1440</figcaption></figure>
        <figure><img alt="AR 390" src="${afterCards.find((c) => c.file === "ar-390-salik-shell.png").src}" /><figcaption>AR 390</figcaption></figure>
      </div>
    </section>
  </main>
  <script>
    const buttons = document.querySelectorAll("nav button");
    const sections = document.querySelectorAll("main section");
    buttons.forEach((button) => {
      button.addEventListener("click", () => {
        buttons.forEach((item) => item.classList.remove("active"));
        sections.forEach((item) => item.classList.remove("active"));
        button.classList.add("active");
        document.getElementById(button.dataset.tab).classList.add("active");
      });
    });
  </script>
</body>
</html>
`;

await writeFile(outFile, html);
console.log(outFile);
