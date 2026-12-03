import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 使用本地组件和模拟 IPC；与 Tauri 的 1420 开发端口分开。
export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', port: 1425, strictPort: true },
});
