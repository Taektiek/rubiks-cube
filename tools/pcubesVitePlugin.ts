import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import type { Plugin, ViteDevServer, PreviewServer } from 'vite';
import { parseLibraryCatalog } from './pcubesCatalog.mjs';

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
