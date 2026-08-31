import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // 相对路径,方便被本地 Node 服务以任意子路径托管
  base: './',
  // 开发模式:把 /api 与 /health 代理到本地监控服务,先跑 node server.js 即可热更新调试
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8788',
      '/health': 'http://127.0.0.1:8788',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
