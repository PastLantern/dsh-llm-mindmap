import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function rewriteRoutePathPlugin(): Plugin {
  return {
    name: 'mindmap-route-path',
    apply: 'build',
    transformIndexHtml(html) {
      return html
        .replaceAll('href="./assets/', 'href="__ROUTE_PATH__/ui/assets/')
        .replaceAll('src="./assets/', 'src="__ROUTE_PATH__/ui/assets/');
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), rewriteRoutePathPlugin()],
  build: {
    outDir: '../lib/ui',
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    port: 5173,
    proxy: {
      '/llm-mindmap/api': {
        target: 'http://127.0.0.1:3090',
        changeOrigin: true,
      },
    },
  },
});
