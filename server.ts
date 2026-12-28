import 'dotenv/config';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProd = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 3000;

interface CloudinaryCreds {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

function validateCreds(body: unknown): { ok: true; creds: CloudinaryCreds } | { ok: false; error: string } {
  const b = (body || {}) as Record<string, unknown>;
  const cloudName = String(b.cloudName ?? '').trim();
  const apiKey = String(b.apiKey ?? '').trim();
  const apiSecret = String(b.apiSecret ?? '').trim();

  if (!cloudName || !/^[a-zA-Z0-9_-]{2,64}$/.test(cloudName)) {
    return { ok: false, error: 'Valid Cloud Name is required (alphanumeric, hyphens, underscores).' };
  }
  if (!apiKey || !/^[a-zA-Z0-9_-]{4,64}$/.test(apiKey)) {
    return { ok: false, error: 'Valid Cloudinary API Key is required.' };
  }
  if (!apiSecret || apiSecret.length < 6 || /\s/.test(apiSecret)) {
    return { ok: false, error: 'Valid Cloudinary API Secret is required.' };
  }
  return { ok: true, creds: { cloudName, apiKey, apiSecret } };
}

function signCloudinaryParams(params: Record<string, string | number>, apiSecret: string): string {
  const sorted = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== '')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return crypto.createHash('sha1').update(`${sorted}${apiSecret}`).digest('hex');
}

function isBlockedIp(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::' || lower === '0.0.0.0') return true;
  if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('ff')) {
    return true;
  }
  const v4Match = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  const v4 = v4Match ? v4Match[1] : lower;
  const parts = v4.split('.').map((n) => parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function stripRemoteScripts(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/<meta\b[^>]*http-equiv=["']?refresh["']?[^>]*>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

async function createServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '25mb' }));

  // -------------------------------------------------------------------------
  // Cloudinary 3-Variable BYOV Signed Routes (never logs or stores secrets)
  // -------------------------------------------------------------------------

  app.post('/api/cloudinary/test', async (req: Request, res: Response) => {
    const check = validateCreds(req.body);
    if (!check.ok) {
      res.status(400).json({ ok: false, message: check.error });
      return;
    }
    const { cloudName, apiKey, apiSecret } = check.creds;
    try {
      const auth = Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');
      const upstream = await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/resources/image?max_results=1`,
        {
          headers: { Authorization: `Basic ${auth}` },
          signal: AbortSignal.timeout(10000),
        }
      );
      const data = (await upstream.json().catch(() => ({}))) as { error?: { message?: string }; resources?: unknown[] };
      if (!upstream.ok) {
        res.status(upstream.status === 401 ? 401 : 400).json({
          ok: false,
          message: data.error?.message || `Cloudinary rejected credentials (HTTP ${upstream.status}).`,
        });
        return;
      }
      res.json({
        ok: true,
        message: `Connected & authenticated with Cloudinary cloud "${cloudName}". Signed sync is active.`,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        message: `Could not reach Cloudinary API: ${err instanceof Error ? err.message : 'network error'}`,
      });
    }
  });

  app.post('/api/cloudinary/upload', async (req: Request, res: Response) => {
    const check = validateCreds(req.body);
    if (!check.ok) {
      res.status(400).json({ ok: false, error: check.error });
      return;
    }
    const { cloudName, apiKey, apiSecret } = check.creds;
    const body = req.body as Record<string, unknown>;
    const fileData = String(body.fileData ?? '');
    const filename = String(body.filename ?? 'upload.bin').slice(0, 120);
    const folder = String(body.folder ?? 'lapse-ai')
      .trim()
      .replace(/^\/+|\/+$/g, '')
      .replace(/[^a-zA-Z0-9/_-]/g, '-');
    const requestedType = String(body.resourceType ?? 'auto');
    const resourceType = ['image', 'raw', 'video', 'auto'].includes(requestedType)
      ? requestedType
      : 'auto';

    if (!fileData) {
      res.status(400).json({ ok: false, error: 'Missing fileData payload.' });
      return;
    }

    try {
      const timestamp = Math.floor(Date.now() / 1000);
      const signParams: Record<string, string | number> = { timestamp };
      if (folder) signParams.folder = folder;
      const signature = signCloudinaryParams(signParams, apiSecret);

      const form = new FormData();
      form.append('file', fileData);
      form.append('api_key', apiKey);
      form.append('timestamp', String(timestamp));
      form.append('signature', signature);
      if (folder) form.append('folder', folder);

      const upstream = await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${resourceType}/upload`,
        {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(30000),
        }
      );
      const payload = (await upstream.json().catch(() => ({}))) as Record<string, unknown>;
      if (!upstream.ok) {
        const errObj = payload.error as { message?: string } | undefined;
        res.status(400).json({
          ok: false,
          error: errObj?.message || `Cloudinary upload failed (HTTP ${upstream.status}).`,
        });
        return;
      }

      res.json({
        ok: true,
        asset: {
          publicId: String(payload.public_id || filename),
          secureUrl: String(payload.secure_url || payload.url || ''),
          resourceType: String(payload.resource_type || resourceType),
          originalFilename: String(payload.original_filename || filename),
          bytes: Number(payload.bytes || 0),
          format: String(payload.format || filename.split('.').pop() || ''),
          createdAt: Date.now(),
        },
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: `Upload request failed: ${err instanceof Error ? err.message : 'network error'}`,
      });
    }
  });

  app.post('/api/cloudinary/list', async (req: Request, res: Response) => {
    const check = validateCreds(req.body);
    if (!check.ok) {
      res.status(400).json({ ok: false, error: check.error });
      return;
    }
    const { cloudName, apiKey, apiSecret } = check.creds;
    const body = req.body as Record<string, unknown>;
    const folder = String(body.folder ?? '').trim().replace(/^\/+|\/+$/g, '');
    const prefix = folder ? `&prefix=${encodeURIComponent(folder)}` : '';

    try {
      const auth = Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');
      const [imgRes, rawRes] = await Promise.all([
        fetch(
          `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/resources/image/upload?max_results=50${prefix}`,
          { headers: { Authorization: `Basic ${auth}` }, signal: AbortSignal.timeout(10000) }
        ),
        fetch(
          `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/resources/raw/upload?max_results=50${prefix}`,
          { headers: { Authorization: `Basic ${auth}` }, signal: AbortSignal.timeout(10000) }
        ),
      ]);

      const imgJson = (await imgRes.json().catch(() => ({ resources: [] }))) as { resources?: Record<string, unknown>[] };
      const rawJson = (await rawRes.json().catch(() => ({ resources: [] }))) as { resources?: Record<string, unknown>[] };

      const combined = [...(imgJson.resources || []), ...(rawJson.resources || [])]
        .map((r) => ({
          publicId: String(r.public_id || ''),
          secureUrl: String(r.secure_url || r.url || ''),
          resourceType: String(r.resource_type || 'raw'),
          originalFilename: String(r.public_id || '').split('/').pop() || 'file',
          bytes: Number(r.bytes || 0),
          format: String(r.format || ''),
          createdAt: r.created_at ? Date.parse(String(r.created_at)) : Date.now(),
        }))
        .sort((a, b) => b.createdAt - a.createdAt);

      res.json({ ok: true, assets: combined });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: `Could not list Cloudinary resources: ${err instanceof Error ? err.message : 'network error'}`,
      });
    }
  });

  app.post('/api/cloudinary/delete', async (req: Request, res: Response) => {
    const check = validateCreds(req.body);
    if (!check.ok) {
      res.status(400).json({ ok: false, error: check.error });
      return;
    }
    const { cloudName, apiKey, apiSecret } = check.creds;
    const body = req.body as Record<string, unknown>;
    const publicId = String(body.publicId ?? '').trim();
    const resourceTypeRaw = String(body.resourceType ?? 'image');
    const resourceType = ['image', 'raw', 'video'].includes(resourceTypeRaw) ? resourceTypeRaw : 'image';

    if (!publicId) {
      res.status(400).json({ ok: false, error: 'Missing publicId.' });
      return;
    }

    try {
      const timestamp = Math.floor(Date.now() / 1000);
      const signature = signCloudinaryParams({ public_id: publicId, timestamp }, apiSecret);
      const form = new FormData();
      form.append('public_id', publicId);
      form.append('api_key', apiKey);
      form.append('timestamp', String(timestamp));
      form.append('signature', signature);

      const upstream = await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${resourceType}/destroy`,
        {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(10000),
        }
      );
      const data = (await upstream.json().catch(() => ({}))) as Record<string, unknown>;
      if (!upstream.ok) {
        res.status(400).json({ ok: false, error: `Delete failed (HTTP ${upstream.status}).` });
        return;
      }
      res.json({ ok: true, result: data.result });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: `Delete request failed: ${err instanceof Error ? err.message : 'network error'}`,
      });
    }
  });

  // -------------------------------------------------------------------------
  // SSRF-Hardened Remote Web Proxy (for XP Container Browser App)
  // -------------------------------------------------------------------------

  app.get('/api/proxy', async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url ?? '').trim();
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ ok: false, error: 'Invalid URL.' });
      return;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      res.status(400).json({ ok: false, error: 'Only http:// and https:// URLs are allowed.' });
      return;
    }

    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal'
    ) {
      res.status(403).json({ ok: false, error: 'Blocked private or loopback host.' });
      return;
    }

    try {
      const addresses = await dns.lookup(host, { all: true });
      if (!addresses.length || addresses.some((a) => isBlockedIp(a.address))) {
        res.status(403).json({ ok: false, error: 'Destination resolves to a blocked IP range.' });
        return;
      }

      const upstream = await fetch(parsed.toString(), {
        headers: {
          'User-Agent': 'LapseAI-ContainerBrowser/1.0',
          Accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.8',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(10000),
      });

      const contentType = upstream.headers.get('content-type') || 'text/plain';
      const maxBytes = 2 * 1024 * 1024;
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.byteLength > maxBytes) {
        res.status(413).json({ ok: false, error: 'Response exceeds 2 MB proxy limit.' });
        return;
      }

      const rawText = buf.toString('utf8');
      if (contentType.includes('html')) {
        const titleMatch = rawText.match(/<title[^>]*>([^<]+)<\/title>/i);
        const title = titleMatch ? titleMatch[1].trim() : parsed.hostname;
        const baseTag = `<base href="${parsed.origin}${parsed.pathname.endsWith('/') ? parsed.pathname : parsed.pathname.slice(0, parsed.pathname.lastIndexOf('/') + 1)}" />`;
        const cleaned = stripRemoteScripts(rawText);
        const withBase = cleaned.includes('<head>')
          ? cleaned.replace('<head>', `<head>${baseTag}`)
          : `${baseTag}${cleaned}`;
        res.json({
          ok: true,
          url: upstream.url || parsed.toString(),
          status: upstream.status,
          contentType,
          title,
          html: withBase,
        });
        return;
      }

      res.json({
        ok: true,
        url: upstream.url || parsed.toString(),
        status: upstream.status,
        contentType,
        title: parsed.hostname,
        html: `<!doctype html><html><body style="font-family:ui-monospace,monospace;padding:16px;white-space:pre-wrap;word-break:break-word;background:#0f172a;color:#e2e8f0">${rawText.replace(/</g, '&lt;')}</body></html>`,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: `Fetch failed: ${err instanceof Error ? err.message : 'network error'}`,
      });
    }
  });

  // -------------------------------------------------------------------------
  // Vite Middleware (dev) or Static Bundle (production)
  // -------------------------------------------------------------------------

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LapseAI server listening on http://localhost:${PORT}`);
  });
}

void createServer();
