import { defineConfig } from 'vitest/config';

export default defineConfig({
  build: {
    // Bundle for Node rather than the browser
    ssr: 'src/index.ts',
    target: 'node24',
    sourcemap: true,
  },
  test: {
    environment: 'node',
    include: ['{src,infra}/**/*.test.ts'],
  },
});
