import type { CloudinaryAsset, CloudinaryConfig } from '../types/desktop';
import { validateCloudinary3Vars } from '../utils/lapseLogic';

const CONFIG_KEY = 'lapse_byov_cloudinary_config_v2';
const ASSETS_KEY = 'lapse_byov_cloudinary_assets_v2';

export const DEFAULT_CLOUDINARY_CONFIG: CloudinaryConfig = {
  enabled: false,
  storageMode: 'offline',
  cloudName: '',
  apiKey: '',
  apiSecret: '',
  folder: 'lapse-ai',
};

export function loadCloudinaryConfig(): CloudinaryConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return { ...DEFAULT_CLOUDINARY_CONFIG };
    const parsed = JSON.parse(raw) as Partial<CloudinaryConfig>;
    return {
      ...DEFAULT_CLOUDINARY_CONFIG,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_CLOUDINARY_CONFIG };
  }
}

export function saveCloudinaryConfig(config: CloudinaryConfig): void {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  } catch {
    // ignore storage quota failure
  }
}

export function loadCloudinaryAssets(): CloudinaryAsset[] {
  try {
    const raw = localStorage.getItem(ASSETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CloudinaryAsset[]) : [];
  } catch {
    return [];
  }
}

export function saveCloudinaryAssets(assets: CloudinaryAsset[]): void {
  try {
    localStorage.setItem(ASSETS_KEY, JSON.stringify(assets.slice(0, 200)));
  } catch {
    // ignore
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to encode file for upload.'));
    reader.readAsDataURL(blob);
  });
}

export async function uploadBlobToCloudinary(
  blob: Blob,
  filename: string,
  config: CloudinaryConfig,
  vfsPath?: string
): Promise<CloudinaryAsset> {
  if (!config.enabled) {
    throw new Error('Cloudinary BYOV is disabled. Enter your 3 variables in Settings → Cloudinary BYOV.');
  }
  const check = validateCloudinary3Vars(config);
  if (!check.valid) {
    throw new Error(check.errors.join(' '));
  }
  if (!navigator.onLine) {
    throw new Error('Device is offline. File saved locally to IndexedDB instead.');
  }

  const fileData = await blobToDataUrl(blob);
  const resourceType = blob.type.startsWith('image/') ? 'image' : 'auto';

  const res = await fetch('/api/cloudinary/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      cloudName: config.cloudName.trim(),
      apiKey: config.apiKey.trim(),
      apiSecret: config.apiSecret.trim(),
      folder: config.folder.trim() || 'lapse-ai',
      filename,
      resourceType,
      fileData,
    }),
  });

  const payload = (await res.json().catch(() => null)) as
    | { ok?: boolean; error?: string; asset?: Omit<CloudinaryAsset, 'id' | 'vfsPath'> }
    | null;

  if (!res.ok || !payload?.ok || !payload.asset) {
    throw new Error(payload?.error || `Cloudinary upload failed (HTTP ${res.status}).`);
  }

  return {
    ...payload.asset,
    id: `cld-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    vfsPath,
  };
}

export async function listCloudinaryAssets(config: CloudinaryConfig): Promise<CloudinaryAsset[]> {
  const check = validateCloudinary3Vars(config);
  if (!check.valid) throw new Error(check.errors.join(' '));
  if (!navigator.onLine) throw new Error('Device is offline.');

  const res = await fetch('/api/cloudinary/list', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      cloudName: config.cloudName.trim(),
      apiKey: config.apiKey.trim(),
      apiSecret: config.apiSecret.trim(),
      folder: config.folder.trim(),
    }),
  });
  const payload = (await res.json().catch(() => null)) as
    | { ok?: boolean; error?: string; assets?: Array<Omit<CloudinaryAsset, 'id'>> }
    | null;
  if (!res.ok || !payload?.ok || !Array.isArray(payload.assets)) {
    throw new Error(payload?.error || `Failed to list cloud files (HTTP ${res.status}).`);
  }
  return payload.assets.map((a, i) => ({ ...a, id: `cld-rem-${i}-${a.publicId}` }));
}

export async function deleteCloudinaryAsset(
  config: CloudinaryConfig,
  publicId: string,
  resourceType = 'image'
): Promise<void> {
  const check = validateCloudinary3Vars(config);
  if (!check.valid) throw new Error(check.errors.join(' '));
  if (!navigator.onLine) throw new Error('Device is offline.');

  const res = await fetch('/api/cloudinary/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      cloudName: config.cloudName.trim(),
      apiKey: config.apiKey.trim(),
      apiSecret: config.apiSecret.trim(),
      publicId,
      resourceType,
    }),
  });
  const payload = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
  if (!res.ok || !payload?.ok) {
    throw new Error(payload?.error || `Failed to delete remote asset (HTTP ${res.status}).`);
  }
}

export async function testCloudinaryConfig(config: CloudinaryConfig): Promise<{
  ok: boolean;
  message: string;
}> {
  const check = validateCloudinary3Vars(config);
  if (!check.valid) {
    return { ok: false, message: check.errors.join(' ') };
  }
  if (!navigator.onLine) {
    return { ok: false, message: 'You appear to be offline. Reconnect to test Cloudinary.' };
  }
  try {
    const res = await fetch('/api/cloudinary/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cloudName: config.cloudName.trim(),
        apiKey: config.apiKey.trim(),
        apiSecret: config.apiSecret.trim(),
      }),
    });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
    return {
      ok: Boolean(res.ok && body?.ok),
      message: body?.message || `Server responded with HTTP ${res.status}.`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Network error reaching local signing route: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
