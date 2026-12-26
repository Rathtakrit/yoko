import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

function readPackageVersion(): string {
  try {
    const raw = readFileSync(new URL('./package.json', import.meta.url), 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    return parsed.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function readGitSha(): string {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim() || 'dev';
  } catch {
    return 'dev';
  }
}

export interface PrecacheEntry {
  path: string;
  content: string | Uint8Array;
}

export interface PrecacheManifest {
  cacheName: string;
  precacheUrls: string[];
  hashedAssets: string[];
}

export function normalizeRelPath(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

export function shouldPrecacheFile(relPath: string): boolean {
  const normalized = normalizeRelPath(relPath);
  if (!normalized) return false;
  const segments = normalized.split('/');
  if (segments.some((seg) => seg.startsWith('.'))) return false;
  if (normalized === 'sw.js' || normalized === 'CNAME') return false;
  if (normalized.endsWith('.map') || normalized.endsWith('.txt')) return false;
  return true;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function buildPrecacheManifest(entries: readonly PrecacheEntry[]): PrecacheManifest {
  const deduped = new Map<string, Uint8Array>();
  for (const entry of entries) {
    const normalized = normalizeRelPath(entry.path);
    if (!shouldPrecacheFile(normalized)) continue;
    const bytes =
      typeof entry.content === 'string'
        ? Buffer.from(entry.content, 'utf8')
        : entry.content;
    deduped.set(normalized, bytes);
  }

  const sortedPaths = [...deduped.keys()].sort(compareCodeUnits);
  const hash = createHash('sha256');
  for (const relPath of sortedPaths) {
    hash.update(relPath);
    hash.update('\0');
    hash.update(deduped.get(relPath)!);
    hash.update('\0');
  }

  const digest = hash.digest('hex').slice(0, 12);
  const precacheUrls = sortedPaths.map((relPath) => `./${relPath}`);
  const hashedAssets = sortedPaths.filter(
    (relPath) =>
      relPath.startsWith('assets/') && (relPath.endsWith('.js') || relPath.endsWith('.css')),
  );

  return {
    cacheName: `yoko-precache-${digest}`,
    precacheUrls,
    hashedAssets,
  };
}

export function renderServiceWorkerSource(template: string, manifest: PrecacheManifest): string {
  const replacements: ReadonlyArray<readonly [string, string]> = [
    ["'__YOKO_CACHE_NAME__'", JSON.stringify(manifest.cacheName)],
    ["'__YOKO_PRECACHE_URLS__'", JSON.stringify(manifest.precacheUrls)],
    ["'__YOKO_HASHED_ASSETS__'", JSON.stringify(manifest.hashedAssets)],
  ];
  let out = template;
  for (const [sentinel, value] of replacements) {
    if (!out.includes(sentinel)) {
      throw new Error(`Missing service worker template placeholder: ${sentinel}`);
    }
    out = out.replace(sentinel, value);
  }
  return out;
}

export function collectPublicFiles(publicDir: string): PrecacheEntry[] {
  if (!existsSync(publicDir)) return [];
  const entries: PrecacheEntry[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const fullPath = path.join(dir, name);
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        walk(fullPath);
      } else if (stat.isFile()) {
        const relPath = path.relative(publicDir, fullPath);
        if (shouldPrecacheFile(relPath)) {
          entries.push({
            path: normalizeRelPath(relPath),
            content: readFileSync(fullPath),
          });
        }
      }
    }
  };
  walk(publicDir);
  return entries;
}

export function createServiceWorkerPlugin(): Plugin {
  let publicDir = path.join(ROOT_DIR, 'public');
  let templatePath = path.join(ROOT_DIR, 'src', 'sw.js');

  return {
    name: 'yoko-sw-precache',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      publicDir = config.publicDir;
      templatePath = path.join(config.root, 'src', 'sw.js');
    },
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const entries: PrecacheEntry[] = collectPublicFiles(publicDir);
        for (const [fileName, output] of Object.entries(bundle)) {
          const content = output.type === 'chunk' ? output.code : output.source;
          entries.push({ path: fileName, content });
        }
        const manifest = buildPrecacheManifest(entries);
        const template = readFileSync(templatePath, 'utf8');
        const source = renderServiceWorkerSource(template, manifest);
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source,
        });
      },
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [createServiceWorkerPlugin()],
  define: {
    __APP_VERSION__: JSON.stringify(readPackageVersion()),
    __GIT_SHA__: JSON.stringify(readGitSha()),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  test: {
    include: ['src/**/*.test.ts', 'vite.config.test.ts'],
  },
});
