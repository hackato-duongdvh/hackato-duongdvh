import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const host = process.env.PREVIEW_HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 4173);

createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  const isHome = path === '/';
  if (!isHome && !/^\/profile\/cards\/[a-z0-9-]+\.svg$/.test(path)) {
    response.writeHead(404).end('Not found');
    return;
  }
  try {
    const file = new URL(isHome ? 'preview.html' : path.slice('/profile/'.length), import.meta.url);
    const bytes = await readFile(file);
    response.writeHead(200, {
      'content-type': isHome ? 'text/html; charset=utf-8' : 'image/svg+xml; charset=utf-8',
      'cache-control': 'no-cache'
    }).end(bytes);
  } catch {
    response.writeHead(404).end('Run npm run render to generate the preview.');
  }
}).listen(port, host, () => console.log(`Preview: http://${host}:${port}`));
