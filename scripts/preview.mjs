import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.ico': 'image/x-icon', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
};

export function createPreviewServer() {
  return createServer(async (request, response) => {
    try {
      const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
      if (!file.startsWith(root + sep)) throw new Error();
      const parts = file.slice(root.length + 1).split(sep);
      if (parts.some(part => part.startsWith('.')) || (parts.length > 1 && !['Images', 'Videos'].includes(parts[0]))) {
        throw new Error();
      }
      const extension = extname(file).toLowerCase();
      if (parts.length === 1 && !['.html', '.js', '.css'].includes(extension) && parts[0] !== 'rezepte.json') throw new Error();
      if (!(await stat(file)).isFile()) throw new Error();
      response.writeHead(200, { 'Content-Type': types[extension] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      const stream = createReadStream(file);
      stream.on('error', () => response.destroy());
      stream.pipe(response);
    } catch {
      response.writeHead(404).end();
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  createPreviewServer().listen(8000, '127.0.0.1', () => console.log('Kcooks preview at http://127.0.0.1:8000/'));
}
