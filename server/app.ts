import express from 'express';
import cookieParser from 'cookie-parser';
import type { DatabaseSync } from 'node:sqlite';
import { attachAuth, requireAuth } from './helpers.js';
import { createAuthRouter } from './routes/auth.js';
import { createManageRouter } from './routes/manage.js';
import { createParentRouter, createStudentRouter } from './routes/portal.js';
import { downloadFromB2 } from '../shared/b2.js';

export function createApp(db: DatabaseSync) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });
  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());
  app.use(attachAuth(db));

  app.use('/api', createAuthRouter(db));
  app.use('/api/manage', createManageRouter(db));
  app.use('/api/student', createStudentRouter(db));
  app.use('/api/parent', createParentRouter(db));

  app.get('/api/files/{*key}', requireAuth, async (req, res) => {
    const keyId = process.env.B2_KEY_ID || '';
    const applicationKey = process.env.B2_APPLICATION_KEY || '';
    const bucketName = process.env.B2_BUCKET_NAME || 'laasya-innovations-storage';
    if (!keyId || !applicationKey) {
      res.status(500).json({ error: 'Storage not configured' });
      return;
    }
    const rawKey = req.params.key;
    const fileKey = (Array.isArray(rawKey) ? rawKey.join('/') : String(rawKey || '')).replace(/\\/g, '/');
    if (!fileKey || fileKey.startsWith('/') || fileKey.split('/').some((seg) => seg === '..' || seg === '.')) {
      res.status(400).json({ error: 'Invalid file key' });
      return;
    }
    const role = (req as { user?: { role?: string } }).user?.role;
    if (fileKey.startsWith('backups/') && role !== 'owner') {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    if (!fileKey.startsWith('materials/') && role !== 'owner') {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    try {
      const upstream = await downloadFromB2({ keyId, applicationKey, bucketName }, fileKey);
      if (!upstream.ok) {
        const status = upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
        res.status(status).json({ error: 'File not found in storage' });
        return;
      }
      res.setHeader('Content-Type', upstream.headers.get('Content-Type') || 'application/octet-stream');
      const baseName = (fileKey.split('/').pop() || 'attachment').replace(/[^a-zA-Z0-9._-]/g, '_');
      res.setHeader('Content-Disposition', `inline; filename="${baseName}"`);
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch {
      res.status(502).json({ error: 'Storage download failed' });
    }
  });

  app.get('/favicon.ico', (_req, res) => {
    res.status(204).end();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'laasya-innovations-portal' });
  });

  return app;
}
