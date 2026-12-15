// Read-only pre-live review. This tool cannot promote, sign, install or deploy a package.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const expected = new Set([
  "6284f0f2d1a0a2a0e13ec686596a8cc199549a35c44d8dd2f62058e401becbcb",
  "ddf4d2ceeb6f13bb1ca4b4393b0b81a461bb55b3d9a7e9da4412deafbffd77bd",
  "beb13ba0ac1de232ae1cb4ad4c50a8545519ae1455350e60696f648683d7f49d",
]);
const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");
function inspect(root, target) {
  const manifest = fs.readFileSync(path.join(root, "SHA256SUMS"));
  if (!expected.has(sha(manifest))) throw Error("Unknown or altered manifest");
  const entries = new Map();
  for (const line of manifest.toString("utf8").trimEnd().split(/\r?\n/)) {
    const [, hash, item] = /^([a-f0-9]{64}) {2}(.+)$/.exec(line);
    entries.set(path.normalize(item), hash);
  }
  let checked = 0;
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      const key = path.relative(root, file);
      if (entry.isSymbolicLink()) throw Error("Link in release");
      if (entry.isDirectory()) {
        walk(file);
        continue;
      }
      if (key === "SHA256SUMS") continue;
      if (!entry.isFile() || !entries.has(key)) throw Error("Unexpected file");
      const data = fs.readFileSync(file);
      if (sha(data) !== entries.get(key)) throw Error("Integrity mismatch");
      if (
        /(^|[\\/])(\.env(\..*)?|config\.json|device\.txt|health\.json|cookies|state|\.auth|storageState\.json|credentials|user data|default)([\\/]|$)|\.(key|pem|pfx|sqlite|db|log|har)$/i.test(
          key,
        )
      ) {
        throw Error("Runtime or credential file in package");
      }
      if (
        /\.(js|json|cjs|txt|ps1|md|html|ts)$/i.test(key) &&
        /cxk_[a-z0-9]{8}\.[a-f0-9]{40,}|-----BEGIN (RSA |EC )?PRIVATE KEY-----|postgres(?:ql)?:\/\/\w+:[^@\s]{4,}@|sk_live_[a-z0-9]{15,}/i.test(
          data.toString("utf8"),
        )
      ) {
        throw Error("Credential pattern found");
      }
      entries.delete(key);
      checked++;
    }
  }
  walk(root);
  if (entries.size !== 0) throw Error("Missing file");
  console.log("Verified pre-live files", checked);
  if (target === "production") {
    console.error(
      "BLOCKED: This build is DEMO-capable and includes synthetic selectors. It cannot be approved for production.",
    );
    process.exitCode = 2;
  } else if (target !== "pre-live") throw Error("Specify pre-live or production");
  else console.log("Pre-live inventory only. No known credential patterns found.");
}
try {
  inspect(path.resolve(process.argv[2]), process.argv[3]);
} catch (error) {
  console.error("Review failed", error.message);
  process.exitCode = 1;
}
