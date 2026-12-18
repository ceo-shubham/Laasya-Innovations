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
    const fileKey = Array.isArray(rawKey) ? rawKey.join('/') : String(rawKey || '');
    const upstream = await downloadFromB2({ keyId, applicationKey, bucketName }, fileKey);
    if (!upstream.ok) {
      res.status(upstream.status).json({ error: 'File not found in storage' });
      return;
    }
    res.setHeader('Content-Type', upstream.headers.get('Content-Type') || 'application/octet-stream');
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.send(buf);
  });

  app.get('/favicon.ico', (_req, res) => {
    res.status(204).end();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'laasya-innovations-portal' });
  });

  return app;
}
