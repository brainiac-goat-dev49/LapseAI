import { gunzipSync } from 'fflate';
import type { InstalledPackageInfo } from '../types/desktop';
import {
  isTextPath,
  maxSatisfyingVersion,
  parsePackageSpec,
  satisfiesSemver,
  fmtBytes,
} from '../utils/desktopLogic';
import type { ContainerVFS } from './containerVfs';

const REGISTRY = 'https://registry.npmjs.org';
const MODULES_DIR = '/node_modules';
const LOCK_PATH = '/node_modules/.forge-lock.json';
const MAX_PACKAGES = 40;
const MAX_FILES = 6000;
const MAX_BYTES = 24 * 1024 * 1024;

interface TarEntry {
  name: string;
  size: number;
  type: 'file' | 'dir' | 'link';
  bytes?: Uint8Array;
}

function readTar(u8: Uint8Array): TarEntry[] {
  const td = new TextDecoder();
  const out: TarEntry[] = [];
  let off = 0;
  const str = (b: Uint8Array, from: number, to: number) =>
    td.decode(b.subarray(from, to)).replace(/\0[\s\S]*$/, '');
  while (off + 512 <= u8.length) {
    const hdr = u8.subarray(off, off + 512);
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (hdr[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;
    const size = parseInt(str(hdr, 124, 136).trim(), 8) || 0;
    const type = String.fromCharCode(hdr[156]) || '0';
    const prefix = str(hdr, 345, 500);
    let name = str(hdr, 0, 100);
    if (prefix) name = `${prefix}/${name}`;
    const body = u8.subarray(off + 512, off + 512 + size);
    if (type === '0' || type === '\0' || type === '7') {
      out.push({ name, size, type: 'file', bytes: body });
    } else if (type === '5') {
      out.push({ name, size: 0, type: 'dir' });
    } else if (type === '2') {
      out.push({ name, size, type: 'link' });
    }
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

function stripTopDir(entries: TarEntry[]): TarEntry[] {
  const first = entries.find((e) => e.name.includes('/'));
  if (!first) return entries;
  const top = `${first.name.split('/')[0]}/`;
  if (!entries.every((e) => e.name.startsWith(top))) return entries;
  return entries
    .map((e) => ({ ...e, name: e.name.slice(top.length) }))
    .filter((e) => e.name.length > 0);
}

export class ContainerPackageManager {
  constructor(private vfs: ContainerVFS) {}

  private readLock(): Record<string, InstalledPackageInfo> {
    try {
      return JSON.parse(this.vfs.readText(LOCK_PATH)) || {};
    } catch {
      return {};
    }
  }

  private async writeLock(lock: Record<string, InstalledPackageInfo>) {
    await this.vfs.mkdir(MODULES_DIR);
    await this.vfs.write(LOCK_PATH, JSON.stringify(lock, null, 2) + '\n', {
      mime: 'application/json',
    });
  }

  list(): InstalledPackageInfo[] {
    const lock = this.readLock();
    return Object.values(lock).sort((a, b) => a.name.localeCompare(b.name));
  }

  private async fetchMeta(name: string, range: string) {
    const encoded = encodeURIComponent(name).replace(/%40/g, '@');
    const want = (range || 'latest').trim();
    if (want === 'latest' || want === '*' || want === '') {
      const res = await fetch(`${REGISTRY}/${encoded}/latest`);
      if (!res.ok) throw new Error(`Package "${name}" not found (HTTP ${res.status})`);
      const doc = await res.json();
      return {
        name: String(doc.name || name),
        version: String(doc.version),
        tarball: String(doc.dist?.tarball || ''),
        deps: (doc.dependencies || {}) as Record<string, string>,
        description: String(doc.description || ''),
      };
    }
    const res = await fetch(`${REGISTRY}/${encoded}`);
    if (!res.ok) throw new Error(`Package "${name}" not found (HTTP ${res.status})`);
    const doc = await res.json();
    const versions = (doc.versions || {}) as Record<string, { dist?: { tarball?: string }; dependencies?: Record<string, string>; description?: string; name?: string; version?: string }>;
    const tags = (doc['dist-tags'] || {}) as Record<string, string>;
    let resolved: string | null = null;
    if (tags[want]) resolved = tags[want];
    else if (versions[want]?.dist?.tarball) resolved = want;
    else {
      resolved = maxSatisfyingVersion(
        Object.keys(versions).filter((v) => Boolean(versions[v]?.dist?.tarball)),
        want
      );
    }
    if (!resolved || !versions[resolved]) {
      throw new Error(`No version of "${name}" matches "${want}"`);
    }
    const pick = versions[resolved];
    return {
      name: String(pick.name || name),
      version: String(pick.version || resolved),
      tarball: String(pick.dist?.tarball || ''),
      deps: (pick.dependencies || {}) as Record<string, string>,
      description: String(pick.description || ''),
    };
  }

  async view(specStr: string): Promise<{
    name: string;
    version: string;
    description: string;
    deps: string[];
    tarball: string;
  }> {
    const spec = parsePackageSpec(specStr);
    if (!spec.name) throw new Error('Provide a package name.');
    const meta = await this.fetchMeta(spec.name, spec.range);
    return {
      name: meta.name,
      version: meta.version,
      description: meta.description,
      deps: Object.keys(meta.deps),
      tarball: meta.tarball,
    };
  }

  async install(
    specs: string[],
    log?: (msg: string) => void
  ): Promise<InstalledPackageInfo[]> {
    if (!navigator.onLine) {
      throw new Error('Offline mode: connect to Wi-Fi/Data to install new npm packages. Already-installed packages stay cached on your device.');
    }
    const lock = this.readLock();
    const say = (m: string) => {
      try {
        log?.(m);
      } catch {
        // ignore
      }
    };

    let targets = specs.map((s) => s.trim()).filter(Boolean);
    if (targets.length === 0) {
      try {
        const pj = JSON.parse(this.vfs.readText('/projects/hello/package.json'));
        const deps = { ...(pj.dependencies || {}), ...(pj.devDependencies || {}) };
        targets = Object.entries(deps).map(([k, v]) => `${k}@${v}`);
      } catch {
        targets = [];
      }
    }
    if (targets.length === 0) {
      throw new Error('Specify a package name (e.g. npm install lodash).');
    }

    const queue = targets.map(parsePackageSpec).filter((s) => Boolean(s.name));
    const seen = new Set<string>();
    const installed: InstalledPackageInfo[] = [];

    while (queue.length > 0) {
      const spec = queue.shift()!;
      const key = `${spec.name}@${spec.range}`;
      if (seen.has(key)) continue;
      seen.add(key);

      if (installed.length >= MAX_PACKAGES) {
        say(`npm: stopped at ${MAX_PACKAGES} packages per run to protect device storage.`);
        break;
      }

      const existing = lock[spec.name];
      if (
        existing &&
        (spec.range === 'latest' ||
          existing.version === spec.range ||
          satisfiesSemver(existing.version, spec.range))
      ) {
        say(`npm: ${spec.name}@${existing.version} already saved offline`);
        installed.push(existing);
        continue;
      }

      say(`npm: resolving ${spec.name}@${spec.range || 'latest'}…`);
      const meta = await this.fetchMeta(spec.name, spec.range);
      if (!meta.tarball) throw new Error(`Missing tarball URL for ${meta.name}@${meta.version}`);

      say(`npm: downloading ${meta.name}@${meta.version}…`);
      const tRes = await fetch(meta.tarball);
      if (!tRes.ok) throw new Error(`Failed downloading tarball (HTTP ${tRes.status})`);
      const gzBytes = new Uint8Array(await tRes.arrayBuffer());
      const tarBytes = gunzipSync(gzBytes);
      const entries = stripTopDir(readTar(tarBytes));
      if (entries.length === 0) throw new Error(`Empty tarball for ${meta.name}`);

      const destDir = `${MODULES_DIR}/${meta.name}`;
      await this.vfs.mkdir(destDir);
      let files = 0;
      let bytes = 0;
      for (const e of entries) {
        if (e.type === 'link') continue;
        const targetPath = `${destDir}/${e.name}`;
        if (e.type === 'dir') {
          await this.vfs.mkdir(targetPath);
          continue;
        }
        if (!e.bytes) continue;
        if (bytes + e.size > MAX_BYTES || files > MAX_FILES) {
          say(`npm: truncated ${meta.name} to protect browser quota`);
          break;
        }
        bytes += e.size;
        files++;
        if (isTextPath(e.name) || /\.(d\.ts|cjs|mjs|map)$/i.test(e.name)) {
          await this.vfs.write(targetPath, new TextDecoder('utf-8', { fatal: false }).decode(e.bytes));
        } else {
          await this.vfs.write(targetPath, e.bytes);
        }
      }

      const info: InstalledPackageInfo = {
        name: meta.name,
        version: meta.version,
        tarball: meta.tarball,
        deps: meta.deps,
        files,
        bytes,
        installedAt: new Date().toISOString(),
      };
      lock[meta.name] = info;
      await this.writeLock(lock);
      installed.push(info);
      say(`npm: installed ${meta.name}@${meta.version} (${files} files, ${fmtBytes(bytes)}) -> saved to device`);

      for (const [depName, depRange] of Object.entries(meta.deps)) {
        queue.push({ name: depName, range: depRange, url: '' });
      }
    }

    return installed;
  }

  async remove(names: string[]): Promise<string[]> {
    const lock = this.readLock();
    const removed: string[] = [];
    for (const name of names) {
      const target = `${MODULES_DIR}/${name}`;
      if (this.vfs.exists(target)) {
        await this.vfs.rm(target, { recursive: true });
        removed.push(name);
      }
      if (lock[name]) {
        delete lock[name];
        if (!removed.includes(name)) removed.push(name);
      }
    }
    await this.writeLock(lock);
    return removed;
  }
}
