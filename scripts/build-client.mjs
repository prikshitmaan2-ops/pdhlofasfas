import * as esbuild from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';

const isWatch = process.argv.includes('--watch');
const distDir = path.resolve(process.cwd(), 'dist');

async function writeHtml() {
  await fs.mkdir(distDir, { recursive: true });
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>StudyCopilot — Learning Studio</title>
    <link rel="stylesheet" href="/assets/main.css" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/assets/main.js"></script>
  </body>
</html>
`;
  await fs.writeFile(path.join(distDir, 'index.html'), html, 'utf-8');
}

const buildOptions = {
  entryPoints: ['src/main.tsx'],
  bundle: true,
  outdir: path.join(distDir, 'assets'),
  format: 'esm',
  jsx: 'automatic',
  sourcemap: true,
  minify: !isWatch,
  loader: {
    '.woff': 'file',
    '.woff2': 'file',
    '.ttf': 'file',
  },
  publicPath: '/assets/',
  logLevel: 'info',
};

await writeHtml();
await fs.mkdir(path.join(distDir, 'assets'), { recursive: true });
await fs.copyFile(
  path.resolve(process.cwd(), 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),
  path.join(distDir, 'assets/pdf.worker.min.mjs')
);

if (isWatch) {
  const ctx = await esbuild.context(buildOptions);
  await ctx.watch();
  console.log('Watching client files with esbuild...');
} else {
  await esbuild.build(buildOptions);
}
