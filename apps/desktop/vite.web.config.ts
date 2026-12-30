import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { createRequire } from 'node:module';

// The language extensions and the dark theme can resolve different copies
// of the parser. Their highlighting tags must have the same object identity.
// Resolve from the web editor only, leaving the native application unchanged.
const fromApp = createRequire(path.join(__dirname, 'package.json'));
const language = createRequire(fromApp.resolve('@codemirror/lang-html')).resolve('@codemirror/language');
const fromLanguage = createRequire(language);
const editorPackages = Object.fromEntries(
  ['@codemirror/language', '@lezer/common', '@lezer/highlight', '@lezer/lr'].map((name) => {
    const entry = name === '@codemirror/language' ? language : fromLanguage.resolve(name);
    // Let Vite choose the ES module from each package's dist directory.
    return [name, path.resolve(path.dirname(entry), '..')];
  })
);

export default defineConfig({
  root: path.resolve(__dirname, 'web'),
  base: '/web/',
  publicDir: false,
  plugins: [react()],
  css: { postcss: __dirname },
  resolve: {
    alias: {
      ...editorPackages,
      // Reuse the desktop artwork without exposing the public folder over Web.
      '/assets/agent-characters': path.resolve(__dirname, 'public/assets/agent-characters'),
      '/assets/chat-backgrounds': path.resolve(__dirname, 'public/assets/chat-backgrounds'),
      '@/lib/accomplish': path.resolve(__dirname, 'src/renderer/desk-web/answer-adapter.ts'),
      '@': path.resolve(__dirname, 'src/renderer'),
      '@main': path.resolve(__dirname, 'src/main'),
      '@shared': path.resolve(__dirname, '../../packages/shared/src'),
      '@accomplish/shared': path.resolve(__dirname, '../../packages/shared/src'),
    },
  },
  build: {
    outDir: path.resolve(__dirname, 'dist/web'),
    emptyOutDir: true,
    rollupOptions: {
      input: { web: path.resolve(__dirname, 'web/index.html'), sw: path.resolve(__dirname, 'web/sw.ts') },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
        // The gateway accepts only simple filenames, including for avatars
        // whose original names contain spaces.
        assetFileNames: ({ names }) =>
          names.some((name) => /[^\w.-]/.test(name)) ? 'assets/[hash][extname]' : 'assets/[name]-[hash][extname]',
      },
    },
  },
});
