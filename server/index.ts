import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { openDatabase } from './db.js';
import { createApp } from './app.js';

const PORT = Number(process.env.PORT || 3000);
const isProd = process.argv.includes('--prod') || process.env.NODE_ENV === 'production';

async function start() {
  const db = openDatabase();
  const app = createApp(db);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, () => {
    console.log(`Laasya Innovations portal listening on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
