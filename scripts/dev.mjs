import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function startDev() {
  const server = await createServer({
    configFile: path.resolve(rootDir, 'vite.config.ts'),
  });
  await server.listen();
  const address = server.httpServer?.address();
  const port = typeof address === 'object' && address ? address.port : 5173;
  const devUrl = `http://localhost:${port}`;

  await esbuild.build({
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    entryPoints: [path.resolve(rootDir, 'src/preload/index.ts')],
    outfile: path.resolve(rootDir, 'dist-electron/preload.cjs'),
    external: ['electron'],
    alias: { '@shared': path.resolve(rootDir, 'src/shared') },
  });

  await esbuild.build({
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    entryPoints: [path.resolve(rootDir, 'src/main/index.ts')],
    outfile: path.resolve(rootDir, 'dist-electron/main.cjs'),
    external: ['electron', 'node:sqlite'],
    alias: { '@shared': path.resolve(rootDir, 'src/shared') },
  });

  const electronBin = path.resolve(rootDir, 'node_modules/electron/dist/electron.exe');
  const child = spawn(electronBin, ['.'], {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: devUrl,
    },
  });

  child.on('exit', async (code) => {
    await server.close();
    process.exit(code ?? 0);
  });
}

startDev().catch((err) => {
  console.error(err);
  process.exit(1);
});
