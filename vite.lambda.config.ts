import { defineConfig } from 'vite';

// Bundles one Lambda, dependencies included: `--mode api` turns src/api into dist/api
export default defineConfig(({ mode }) => ({
  build: {
    ssr: `src/${mode}/index.ts`,
    outDir: `dist/${mode}`,
    target: 'node24',
    sourcemap: true,
    rolldownOptions: { output: { entryFileNames: 'index.mjs', codeSplitting: false } },
  },
  ssr: { noExternal: true },
}));
