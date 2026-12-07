import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function build() {
  const common = {
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: false,
    logLevel: 'info',
    alias: {
      '@shared': path.resolve(rootDir, 'src/shared'),
    },
  };

  await esbuild.build({
    ...common,
    entryPoints: [path.resolve(rootDir, 'src/main/index.ts')],
    outfile: path.resolve(rootDir, 'dist-electron/main.cjs'),
    external: ['electron', 'node:sqlite'],
  });

  await esbuild.build({
    ...common,
    entryPoints: [path.resolve(rootDir, 'src/preload/index.ts')],
    outfile: path.resolve(rootDir, 'dist-electron/preload.cjs'),
    external: ['electron'],
  });
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
