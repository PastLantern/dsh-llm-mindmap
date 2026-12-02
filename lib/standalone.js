import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { Store } from './store.js';
import { createWebHandler } from './web-ui.js';
import { attachmentRoutes } from './attachments.js';

export async function startStandalone({ workspace = process.cwd(), port = 3090 } = {}) {
  const store = new Store(workspace);
  await store.ready;
  const server = createServer(createWebHandler({ store, extraRoutes: attachmentRoutes() }));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return { store, server, url: `http://127.0.0.1:${server.address().port}/llm-mindmap` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { url } = await startStandalone({ port: Number(process.env.MINDMAP_PORT ?? 3090) });
  console.log(url);
}
