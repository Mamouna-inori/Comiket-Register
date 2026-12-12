import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages プロジェクトサイト（https://mamouna.net/comiket-register/）の
// サブパス配信に対応するため base は相対パス。
export default defineConfig({
  base: './',
  plugins: [react()],
});
