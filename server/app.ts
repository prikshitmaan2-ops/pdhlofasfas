import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { settingsRouter } from './routes/settings.js';
import { subjectsRouter } from './routes/subjects.js';
import { getStorageMode } from './storage.js';

// Prevent Node/undici IPv6 socket drops on networks with flaky IPv6 routing
dns.setDefaultResultOrder('ipv4first');
net.setDefaultAutoSelectFamily(false);

dotenv.config();

export const app = express();

app.use(cors());
app.use(express.json({ limit: '15mb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'study-copilot-api',
    storageMode: getStorageMode(),
  });
});

app.use('/api/settings', settingsRouter);
app.use('/api/subjects', subjectsRouter);

// Serve built frontend locally from dist/ (Vercel serves dist/ directly via CDN)
if (!process.env.VERCEL) {
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }
}
