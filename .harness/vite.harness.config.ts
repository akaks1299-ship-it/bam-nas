import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

const harnessDir = path.resolve(import.meta.dirname);
const repoRoot = path.resolve(harnessDir, '..');
const outDir = path.join(repoRoot, 'preview');

const mockFiles: Record<string, string> = {
  [path.join(repoRoot, 'src/lib/firebase.ts')]: path.join(harnessDir, 'mock-lib-firebase.ts'),
  [path.join(repoRoot, 'src/lib/nasService.ts')]: path.join(harnessDir, 'mock-nasService.ts'),
};

export default defineConfig({
  root: harnessDir,
  base: '/bam-nas/preview/',
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'bam-harness-mocks',
      enforce: 'pre',
      resolveId(source: string, importer: string | undefined) {
        if (source === 'firebase/auth') return path.join(harnessDir, 'mock-firebase-auth.ts');
        if (source === 'firebase/firestore') return path.join(harnessDir, 'mock-firebase-firestore.ts');
        if (importer && (source.startsWith('.') || source.startsWith('/'))) {
          const base = path.resolve(path.dirname(importer), source);
          for (const key of Object.keys(mockFiles)) {
            if (base === key || base === key.replace(/\.ts$/, '')) return mockFiles[key];
          }
        }
        return null;
      },
    },
    {
      name: 'bam-harness-copy-extra',
      closeBundle() {
        if (!fs.existsSync(outDir)) return;
        const wrapper = path.join(harnessDir, 'wrapper.html');
        if (fs.existsSync(wrapper)) fs.copyFileSync(wrapper, path.join(outDir, 'index.html'));
        const icon = path.join(repoRoot, 'public/icon-192.png');
        if (fs.existsSync(icon)) fs.copyFileSync(icon, path.join(outDir, 'icon-192.png'));
        const mp4 = '/workspace/tmp/bam-video-test/tiny.mp4';
        if (fs.existsSync(mp4)) fs.copyFileSync(mp4, path.join(outDir, 'tiny.mp4'));
      },
    },
  ],
  build: {
    outDir,
    emptyOutDir: true,
    rollupOptions: {
      input: path.join(harnessDir, 'frame.html'),
    },
  },
});
