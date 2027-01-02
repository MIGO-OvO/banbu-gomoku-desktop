import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const manifestPath = path.join(__dirname, 'desktop-engines.manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

const targetDir = path.join(repoRoot, manifest.targetDir);
const cacheDir = path.join(repoRoot, manifest.cacheDir);
const verifyOnly = process.argv.includes('--verify-only');

function sha256File(filePath) {
  const hash = createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex').toLowerCase();
}

function fileMatches(filePath, expectedSha256) {
  return fs.existsSync(filePath) && sha256File(filePath) === expectedSha256.toLowerCase();
}

function ensureDownloaded(entry) {
  const dest = path.join(cacheDir, entry.filename);
  if (fileMatches(dest, entry.sha256)) {
    return dest;
  }
  fs.mkdirSync(cacheDir, { recursive: true });
  console.log(`[prepare-desktop] Downloading ${entry.filename}...`);
  execFileSync(
    'curl.exe',
    ['-L', '-C', '-', '--retry', '5', '--retry-delay', '3', '--fail', '-o', dest, entry.url],
    { stdio: 'inherit' },
  );
  const actual = sha256File(dest);
  if (actual !== entry.sha256.toLowerCase()) {
    throw new Error(`SHA-256 mismatch for ${entry.filename}: expected ${entry.sha256}, got ${actual}`);
  }
  return dest;
}

function find7z() {
  const candidates = [
    process.env.SEVEN_ZIP_EXE,
    'C:\\Program Files\\7-Zip\\7z.exe',
    'C:\\Program Files (x86)\\7-Zip\\7z.exe',
    '7z',
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      execFileSync(c, ['i'], { stdio: 'ignore' });
      return c;
    } catch {
      // try next
    }
  }
  throw new Error('7-Zip (7z.exe) not found. Please install 7-Zip or set SEVEN_ZIP_EXE.');
}

function extractEntries(sevenZip, archivePath, outDir, memberPaths) {
  fs.mkdirSync(outDir, { recursive: true });
  execFileSync(sevenZip, ['e', archivePath, `-o${outDir}`, '-y', ...memberPaths], { stdio: 'inherit' });
}

function verifyOutputs(dir = targetDir, outputs = manifest.outputs) {
  const missing = [];
  for (const [relPath, expectedHash] of Object.entries(outputs)) {
    const absPath = path.join(dir, relPath);
    if (!fs.existsSync(absPath)) {
      missing.push(`${relPath} (missing)`);
    } else if (sha256File(absPath) !== expectedHash.toLowerCase()) {
      missing.push(`${relPath} (sha256 mismatch)`);
    }
  }
  return missing;
}

function prepareRapfi() {
  const dir = path.join(targetDir, '..', 'rapfi');
  const license = path.join(repoRoot, 'licenses', 'GPL-3.0.txt');
  const outputs = { ...manifest.rapfi.outputs, 'GPL-3.0.txt': sha256File(license) };
  if (!verifyOnly && verifyOutputs(dir, outputs).length) {
    extractEntries(find7z(), ensureDownloaded(manifest.rapfi), dir, Object.keys(manifest.rapfi.outputs));
    fs.copyFileSync(license, path.join(dir, 'GPL-3.0.txt'));
  }
  const missing = verifyOutputs(dir, outputs);
  if (missing.length) throw new Error(`Rapfi verification failed:\n - ${missing.join('\n - ')}`);
  console.log('[prepare-desktop] Rapfi AVX2 and NNUE weights verified OK.');
}

function main() {
  const initialMissing = verifyOutputs();
  if (initialMissing.length === 0) {
    console.log(`[prepare-desktop] All ${Object.keys(manifest.outputs).length} desktop engine files verified OK.`);
    return;
  }
  if (verifyOnly) {
    throw new Error(`Desktop engine assets incomplete/corrupt:\n - ${initialMissing.join('\n - ')}`);
  }

  // Copy direct models from cache (downloading if absent)
  for (const model of manifest.directModels) {
    const dest = path.join(targetDir, model.target);
    if (fileMatches(dest, model.sha256)) continue;
    const cached = ensureDownloaded(model);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(cached, dest);
  }

  // Extract binaries/DLLs/archive weights via 7-Zip
  const archiveCache = {};
  let sevenZip = null;
  for (const spec of manifest.archiveExtracts) {
    const outDir = path.join(targetDir, spec.outDir);
    if (!sevenZip) sevenZip = find7z();
    if (!archiveCache[spec.source]) {
      archiveCache[spec.source] = ensureDownloaded(manifest.sources[spec.source]);
    }
    extractEntries(sevenZip, archiveCache[spec.source], outDir, spec.members);
    if (spec.rename) {
      for (const [fromName, toName] of Object.entries(spec.rename)) {
        const fromPath = path.join(outDir, fromName);
        const toPath = path.join(outDir, toName);
        if (fs.existsSync(fromPath)) {
          fs.rmSync(toPath, { force: true });
          fs.renameSync(fromPath, toPath);
        }
      }
    }
  }

  const remaining = verifyOutputs();
  if (remaining.length > 0) {
    throw new Error(`Verification failed after preparation:\n - ${remaining.join('\n - ')}`);
  }
  console.log(`[prepare-desktop] Prepared & verified all ${Object.keys(manifest.outputs).length} desktop engine files.`);
}

prepareRapfi();
main();
