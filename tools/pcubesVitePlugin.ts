import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import type { Plugin, ViteDevServer, PreviewServer } from 'vite';

export interface PCubesCatalogItem {
  id: number;
  name: string;
  menu: string;
  group: string;
  category: string;
  inventor: string;
  cls: string;
  file: string;
}

export interface PCubesCategoryInfo {
  key: string;
  group: string;
  category: string;
  count: number;
}

interface PendingJob {
  file: string;
  resolve: (jsonText: string) => void;
  reject: (err: Error) => void;
}

class ExportWorker {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buf = '';
  private activeJob: PendingJob | null = null;
  private queue: PendingJob[] = [];

  constructor(
    private readonly binaryPath: string,
    private readonly cwd: string,
  ) {}

  get load(): number {
    return this.queue.length + (this.activeJob ? 1 : 0);
  }

  private ensureProc(): void {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) return;
    this.buf = '';
    const proc = spawn(this.binaryPath, ['--worker'], {
      cwd: this.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc = proc;

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      this.buf += chunk;
      let nl = this.buf.indexOf('\n');
      while (nl !== -1) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (line && this.activeJob) {
          const job = this.activeJob;
          this.activeJob = null;
          job.resolve(line);
          this.pump();
        }
        nl = this.buf.indexOf('\n');
      }
    });

    proc.on('exit', () => {
      if (this.activeJob) {
        const job = this.activeJob;
        this.activeJob = null;
        job.reject(new Error('pCubes export worker exited unexpectedly'));
      }
      this.proc = null;
      this.pump();
    });
  }

  request(file: string): Promise<string> {
    return new Promise((resolve, reject) => {
      this.queue.push({ file, resolve, reject });
      this.pump();
    });
  }

  private pump(): void {
    if (this.activeJob || this.queue.length === 0) return;
    this.ensureProc();
    const job = this.queue.shift()!;
    this.activeJob = job;
    this.proc!.stdin.write(job.file + '\n');
  }

  dispose(): void {
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.stdin.write('__QUIT__\n');
        this.proc.kill();
      } catch {
        // ignore
      }
    }
    this.proc = null;
  }
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function parseLibraryCatalog(pcubesDir: string): {
  total: number;
  categories: PCubesCategoryInfo[];
  puzzles: PCubesCatalogItem[];
} {
  const libPath = path.join(pcubesDir, 'Library.xml');
  const raw = fs.readFileSync(libPath, 'utf8');
  const blocks = raw.matchAll(/<Puzzle>([\s\S]*?)<\/Puzzle>/g);

  const puzzles: PCubesCatalogItem[] = [];
  const catMap = new Map<string, PCubesCategoryInfo>();
  let id = 0;

  const extract = (block: string, tag: string): string => {
    const m = block.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`));
    return m ? decodeXmlEntities(m[1].trim()) : '';
  };

  const seenFiles = new Set<string>();

  for (const m of blocks) {
    const block = m[1];
    const file = extract(block, 'File').replace(/\\/g, '/');
    if (!file) continue;
    seenFiles.add(file);
    const name = extract(block, 'Name') || path.basename(file, '.xml');
    const menu = extract(block, 'Menu');
    const inventor = extract(block, 'Inventor');
    const cls = extract(block, 'Class') || 'TPuzzle';

    const parts = menu.split('\\').filter(Boolean);
    const group = parts[0] || 'Other';
    const category = parts[1] || 'General';
    const key = `${group} > ${category}`;

    const existing = catMap.get(key);
    if (existing) {
      existing.count++;
    } else {
      catMap.set(key, { key, group, category, count: 1 });
    }

    puzzles.push({
      id: id++,
      name,
      menu,
      group,
      category,
      inventor,
      cls,
      file,
    });
  }

  // Also scan Extra/ for the ~695 additional unindexed 3D XML puzzles!
  const extraDir = path.join(pcubesDir, 'Extra');
  if (fs.existsSync(extraDir)) {
    const walkExtra = (dir: string) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          walkExtra(full);
          continue;
        }
        if (!ent.name.endsWith('.xml') || ent.name.startsWith('_') || ent.name.endsWith('~.xml')) {
          continue;
        }
        const rel = path.relative(pcubesDir, full).replace(/\\/g, '/');
        if (seenFiles.has(rel)) continue;

        let content = '';
        try {
          content = fs.readFileSync(full, 'utf8');
        } catch {
          continue;
        }
        // Only index genuine playable puzzle XMLs (must define Axes or LoadFrom with Figure)
        if (!/<Axes[\s>]/i.test(content) && !/<Figure[\s>]/i.test(content)) {
          continue;
        }

        const xmlName = extract(content, 'Name');
        const name = xmlName || path.basename(ent.name, '.xml');
        const inventor = extract(content, 'Inventor');
        const cls = extract(content, 'Class') || 'TPuzzle';
        const subParts = rel.split('/').slice(1, -1); // e.g. ["Other", "Platonic Solids from KnightCrawler"]
        const group = 'Extra 3D';
        const category =
          subParts.length >= 2
            ? `${subParts[0]} · ${subParts[1]}`
            : subParts[0] || 'Archive';
        const key = `${group} > ${category}`;

        const existing = catMap.get(key);
        if (existing) {
          existing.count++;
        } else {
          catMap.set(key, { key, group, category, count: 1 });
        }

        seenFiles.add(rel);
        puzzles.push({
          id: id++,
          name,
          menu: `${group}\\${category}\\${name}`,
          group,
          category,
          inventor,
          cls,
          file: rel,
        });
      }
    };
    walkExtra(extraDir);
  }

  const categories = Array.from(catMap.values()).sort((a, b) => {
    if (a.group !== b.group) return a.group.localeCompare(b.group);
    return b.count - a.count;
  });

  return { total: puzzles.length, categories, puzzles };
}

export function pcubesApiPlugin(): Plugin {
  const projectRoot = path.resolve(__dirname, '..');
  const pcubesDir = path.join(projectRoot, 'pCubes');
  const binaryPath = path.join(pcubesDir, 'pcubes_export');
  const cacheDir = path.join(pcubesDir, '.web-cache');

  let catalogJsonCache: string | null = null;
  let workers: ExportWorker[] = [];
  const inFlight = new Map<string, Promise<string>>();

  const getWorkers = (): ExportWorker[] => {
    if (workers.length === 0) {
      workers = [
        new ExportWorker(binaryPath, pcubesDir),
        new ExportWorker(binaryPath, pcubesDir),
      ];
    }
    return workers;
  };

  const loadPuzzleJson = async (relFile: string): Promise<string> => {
    const normalized = relFile.replace(/\\/g, '/').replace(/^\/+/, '');
    const resolved = path.resolve(pcubesDir, normalized);
    if (!resolved.startsWith(pcubesDir + path.sep) || !fs.existsSync(resolved)) {
      return JSON.stringify({ ok: false, error: 'Puzzle file not found' });
    }

    const hash = crypto.createHash('sha1').update(normalized).digest('hex');
    const cacheFile = path.join(cacheDir, `${hash}.json`);

    if (fs.existsSync(cacheFile)) {
      return fs.readFileSync(cacheFile, 'utf8');
    }

    const existing = inFlight.get(normalized);
    if (existing) return existing;

    const promise = (async () => {
      const pool = getWorkers();
      const worker = pool[0].load <= pool[1].load ? pool[0] : pool[1];
      const jsonText = await worker.request(normalized);
      try {
        const parsed = JSON.parse(jsonText);
        if (parsed && parsed.ok) {
          fs.mkdirSync(cacheDir, { recursive: true });
          fs.writeFileSync(cacheFile, jsonText, 'utf8');
        }
      } catch {
        // don't cache malformed responses
      }
      return jsonText;
    })();

    inFlight.set(normalized, promise);
    try {
      return await promise;
    } finally {
      inFlight.delete(normalized);
    }
  };

  const attachMiddleware = (server: ViteDevServer | PreviewServer) => {
    server.middlewares.use(async (req, res, next) => {
      const url = req.url || '';
      if (url === '/api/pcubes/catalog') {
        try {
          if (!catalogJsonCache) {
            catalogJsonCache = JSON.stringify(parseLibraryCatalog(pcubesDir));
          }
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(catalogJsonCache);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: String(err) }));
        }
        return;
      }

      if (url.startsWith('/api/pcubes/puzzle')) {
        try {
          const parsedUrl = new URL(url, 'http://127.0.0.1');
          const file = parsedUrl.searchParams.get('file') || '';
          const jsonText = await loadPuzzleJson(file);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(jsonText);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: false, error: String(err) }));
        }
        return;
      }

      next();
    });
  };

  return {
    name: 'pcubes-api',
    configureServer(server) {
      attachMiddleware(server);
      server.httpServer?.once('close', () => {
        workers.forEach((w) => w.dispose());
        workers = [];
      });
    },
    configurePreviewServer(server) {
      attachMiddleware(server);
    },
  };
}
