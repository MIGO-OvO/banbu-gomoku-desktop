import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

if (["build", "bundle"].includes(process.argv[2])) {
  await import("./prepare-desktop-engines.mjs");
}

if (["build", "bundle"].includes(process.argv[2]) && !process.env.TAURI_SIGNING_PRIVATE_KEY) {
  const key = join(homedir(), ".tauri", "banbu-gomoku-desktop.key");
  const config = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  if (existsSync(key) && existsSync(`${key}.pub`) &&
      readFileSync(`${key}.pub`, "utf8").trim() === config.plugins.updater.pubkey) {
    process.env.TAURI_SIGNING_PRIVATE_KEY = key;
  }
}

await import("@tauri-apps/cli/tauri.js");
