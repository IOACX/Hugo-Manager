import { cp, rm } from 'node:fs/promises';
import { build } from 'esbuild';

const outdir = 'dist';
await build({
  entryPoints: ['src/main/main.ts', 'src/main/preload.ts'],
  bundle: true,
  define: {
    'import.meta.dirname': '__dirname',
  },
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  outExtension: { '.js': '.cjs' },
  minifySyntax: true,
  outdir
});
await rm(outdir + '/kanso', { recursive: true, force: true });
await cp('src/main/kanso', outdir + '/kanso', { recursive: true, filter: path => !path.endsWith('.git') });
