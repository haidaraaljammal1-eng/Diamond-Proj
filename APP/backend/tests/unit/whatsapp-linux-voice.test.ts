import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

test("the Linux API image installs ffmpeg for voice conversion", () => {
  const dockerfile = readFileSync(join(root, "Dockerfile"), "utf8");
  const runner = dockerfile.split("AS runner")[1] ?? "";
  assert.match(runner, /apt-get install[^\n]*\bffmpeg\b/);
  const voice = readFileSync(join(root, "src/modules/whatsapp/whapi.voice.ts"), "utf8");
  assert.match(voice, /resolveFfmpegExecutable/);
  assert.match(voice, /WHATSAPP_FFMPEG_PATH/);
});
