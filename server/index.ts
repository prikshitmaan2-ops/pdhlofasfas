import { app } from './app.js';
import { ensureDataDirs } from './storage.js';

const port = Number(process.env.PORT || 3001);

ensureDataDirs().then(() => {
  const server = app.listen(port, () => {
    console.log(
      `Study Copilot API running on http://localhost:${port} (hybrid PDF extractor active)`
    );
  });
  server.requestTimeout = 0;
  server.headersTimeout = 0;
});
