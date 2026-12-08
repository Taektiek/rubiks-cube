// Exports the full pCubes library to static JSON under public/pcubes/ so the
// app works on GitHub Pages (no dev server / API middleware required).
//
// Usage: node tools/exportPCubesStatic.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseLibraryCatalog } from './pcubesCatalog.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pcubesDir = path.join(projectRoot, 'pCubes');
const binaryPath = path.join(pcubesDir, 'pcubes_export');
const cacheDir = path.join(pcubesDir, '.web-cache');
const outDir = path.join(projectRoot, 'public', 'pcubes');
const dataDir = path.join(outDir, 'data');

class Worker {
  constructor() {
    this.proc = spawn(binaryPath, ['--worker'], { cwd: pcubesDir, stdio: ['pipe', 'pipe', 'pipe'] });
    this.buf = '';
    this.active = null;
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      this.buf += chunk;
      let nl = this.buf.indexOf('\n');
      while (nl !== -1) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (line && this.active) {
          const job = this.active;
          this.active = null;
          job.resolve(line);
        }
        nl = this.buf.indexOf('\n');
      }
    });
    this.proc.on('exit', () => {
      if (this.active) {
        const job = this.active;
        this.active = null;
        job.reject(new Error('worker exited'));
      }
    });
  }
  request(file) {
    return new Promise((resolve, reject) => {
      this.active = { resolve, reject };
      this.proc.stdin.write(file + '\n');
    });
  }
}

async function exportOne(worker, relFile) {
  const normalized = relFile.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(pcubesDir, normalized);
  if (!resolved.startsWith(pcubesDir + path.sep) || !fs.existsSync(resolved)) {
    return { ok: false, error: 'not found' };
  }
  const hash = crypto.createHash('sha1').update(normalized).digest('hex');
  const cacheFile = path.join(cacheDir, `${hash}.json`);
  if (fs.existsSync(cacheFile)) {
    return { ok: true, json: fs.readFileSync(cacheFile, 'utf8'), cached: true };
  }
  const json = await worker.request(normalized);
  try {
    const parsed = JSON.parse(json);
    if (parsed && parsed.ok) {
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(cacheFile, json, 'utf8');
    }
    return { ok: !!(parsed && parsed.ok), json };
  } catch {
    return { ok: false, json };
  }
}

async function main() {
  console.log('[export] parsing catalog...');
  const catalog = parseLibraryCatalog(pcubesDir);
  console.log(`[export] catalog: ${catalog.total} puzzles, ${catalog.categories.length} categories`);

  // Resumable: keep existing output so interrupted runs can continue cheaply.
  fs.mkdirSync(dataDir, { recursive: true });

  const workers = [new Worker(), new Worker()];
  let done = 0;
  let okCount = 0;
  let cachedCount = 0;
  let failCount = 0;
  let totalBytes = 0;
  const failures = [];

  let nextIdx = 0;
  const runWorker = async (worker) => {
    while (nextIdx < catalog.puzzles.length) {
      const item = catalog.puzzles[nextIdx++];
      const dest = path.join(dataDir, item.file + '.json');
      if (fs.existsSync(dest)) {
        okCount++;
        totalBytes += fs.statSync(dest).size;
        done++;
        continue;
      }
      try {
        const res = await exportOne(worker, item.file);
        if (res.ok) {
          okCount++;
          if (res.cached) cachedCount++;
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, res.json, 'utf8');
          totalBytes += Buffer.byteLength(res.json);
        } else {
          failCount++;
          if (failures.length < 50) failures.push(item.file);
        }
      } catch (err) {
        failCount++;
        if (failures.length < 50) failures.push(`${item.file} (${err.message})`);
      }
      done++;
      if (done % 200 === 0) {
        console.log(`[export] ${done}/${catalog.total} done (ok=${okCount} cached=${cachedCount} fail=${failCount}, ${(totalBytes / 1e6).toFixed(1)} MB)`);
      }
    }
  };
  await Promise.all(workers.map(runWorker));

  fs.writeFileSync(path.join(outDir, 'catalog.json'), JSON.stringify(catalog), 'utf8');

  console.log(`[export] DONE: ${okCount}/${catalog.total} exported (${cachedCount} from cache), ${failCount} failed`);
  console.log(`[export] data size: ${(totalBytes / 1e6).toFixed(1)} MB, catalog: ${catalog.total} puzzles`);
  if (failures.length) console.log('[export] sample failures:\n  ' + failures.join('\n  '));
  process.exit(0);
}

main().catch((err) => {
  console.error('[export] fatal:', err);
  process.exit(1);
});
