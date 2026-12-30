import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = process.cwd();
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const version = String(pkg.version);
const tag = `v${version}`;
const repo = "MIGO-OvO/banbu-gomoku-desktop";

const nsisDir = resolve(root, "src-tauri", "target", "release", "bundle", "nsis");
if (!existsSync(nsisDir)) {
  throw new Error(`NSIS bundle directory not found: ${nsisDir}`);
}

const { productName } = JSON.parse(readFileSync(resolve(root, "src-tauri/tauri.conf.json"), "utf8"));
const installerName = `${productName}_${version}_x64-setup.exe`;
if (!existsSync(join(nsisDir, installerName))) {
  throw new Error(`${installerName} not found in ${nsisDir}`);
}
const sigName = `${installerName}.sig`;
const installerSrc = join(nsisDir, installerName);
const sigSrc = join(nsisDir, sigName);
if (!existsSync(sigSrc)) {
  throw new Error(`Updater signature (.sig) not found: ${sigSrc}. Ensure TAURI_SIGNING_PRIVATE_KEY was set during tauri build.`);
}

const outDir = resolve(root, "release-artifacts");
mkdirSync(outDir, { recursive: true });

const normalizedExeName = `Banbu-Gomoku-Desktop_${version}_x64-setup.exe`;
const normalizedSigName = `${normalizedExeName}.sig`;
const normalizedShaName = `${normalizedExeName}.sha256`;

const outExe = join(outDir, normalizedExeName);
const outSig = join(outDir, normalizedSigName);
const outSha = join(outDir, normalizedShaName);
const outLatest = join(outDir, "latest.json");

copyFileSync(installerSrc, outExe);
copyFileSync(sigSrc, outSig);

const bytes = readFileSync(outExe);
const sha256 = createHash("sha256").update(bytes).digest("hex").toUpperCase();
writeFileSync(outSha, `${sha256}  ${normalizedExeName}\n`, "utf8");

const signature = readFileSync(outSig, "utf8").trim();
const pubDate = new Date().toISOString();
const downloadUrl = `https://github.com/${repo}/releases/download/${tag}/${normalizedExeName}`;

const latestJson = {
  version,
  notes: `半步五子棋桌面版 ${tag}：内置满血 KataGo (OpenCL GPU / CPU Eigen) 与签名热更新。`,
  pub_date: pubDate,
  platforms: {
    "windows-x86_64": {
      signature,
      url: downloadUrl,
    },
  },
};

writeFileSync(outLatest, `${JSON.stringify(latestJson, null, 2)}\n`, "utf8");

const versionJson = {
  version,
  tag,
  publishedAt: pubDate,
  url: `https://github.com/${repo}/releases/tag/${tag}`,
  installer: downloadUrl,
  sha256,
  mirrors: {},
};
writeFileSync(resolve(root, "version.json"), `${JSON.stringify(versionJson, null, 2)}\n`, "utf8");

console.log(`Generated release artifacts in ${outDir}:`);
console.log(`- ${normalizedExeName} (${(bytes.length / 1024 / 1024).toFixed(2)} MiB)`);
console.log(`- ${normalizedSigName}`);
console.log(`- ${normalizedShaName} (${sha256})`);
console.log(`- latest.json -> ${downloadUrl}`);
