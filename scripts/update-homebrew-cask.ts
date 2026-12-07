#!/usr/bin/env node
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const args = process.argv.slice(2);
let version = "";
let dmgPath = "";
let caskPath = NodePath.resolve(process.cwd(), "Casks/cue.rb");

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === "--version" && args[i + 1]) {
    version = args[++i]!.replace(/^v/, "");
  } else if (arg === "--dmg" && args[i + 1]) {
    dmgPath = args[++i]!;
  } else if (arg === "--cask" && args[i + 1]) {
    caskPath = NodePath.resolve(process.cwd(), args[++i]!);
  }
}

if (!version || !dmgPath) {
  console.error(
    "Usage: node scripts/update-homebrew-cask.ts --version <semver> --dmg <path> [--cask Casks/cue.rb]",
  );
  process.exit(1);
}

const bytes = NodeFS.readFileSync(dmgPath);
const sha256 = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
const current = NodeFS.readFileSync(caskPath, "utf8");

const updated = current
  .replace(/^\s*version\s+"[^"]+"/m, `  version "${version}"`)
  .replace(/^\s*sha256\s+"[^"]+"/m, `  sha256 "${sha256}"`);

if (updated === current) {
  console.log(`Casks/cue.rb already at v${version} (${sha256.slice(0, 12)}…)`);
} else {
  NodeFS.writeFileSync(caskPath, updated);
  console.log(`Updated ${caskPath} to v${version} (sha256: ${sha256})`);
}
