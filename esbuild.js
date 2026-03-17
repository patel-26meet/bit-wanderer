// @ts-check
const { build, context } = require('esbuild');

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

// Extension host bundle (Node.js CJS)
const extensionConfig = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  outfile: 'dist/extension.js',
  external: ['vscode', 'electron'],
  minify: production,
  sourcemap: !production,
};

// Webview bundle (browser IIFE)
const webviewConfig = {
  entryPoints: ['src/webview/main.ts'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  outfile: 'dist/webview.js',
  target: ['chrome120'],
  minify: production,
  sourcemap: !production,
};

// Overlay renderer bundle (Electron renderer IIFE — electron kept external, loaded via nodeIntegration)
const overlayConfig = {
  entryPoints: ['src/overlay/overlayRenderer.ts'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  outfile: 'dist/overlayRenderer.js',
  target: ['chrome120'],
  external: ['electron'],
  minify: production,
  sourcemap: !production,
};

// Overlay process bundle (Electron main process — CJS, electron external)
const overlayProcessConfig = {
  entryPoints: ['src/overlay/overlayProcess.js'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  outfile: 'dist/overlayProcess.js',
  external: ['electron'],
  minify: production,
  sourcemap: !production,
};

async function main() {
  if (watch) {
    const [extCtx, webCtx, overlayCtx, overlayProcCtx] = await Promise.all([
      context(extensionConfig),
      context(webviewConfig),
      context(overlayConfig),
      context(overlayProcessConfig),
    ]);
    await Promise.all([extCtx.watch(), webCtx.watch(), overlayCtx.watch(), overlayProcCtx.watch()]);
    console.log('[esbuild] Watching for changes...');
  } else {
    await Promise.all([build(extensionConfig), build(webviewConfig), build(overlayConfig), build(overlayProcessConfig)]);
    console.log('[esbuild] Build complete');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
