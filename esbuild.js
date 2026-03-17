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
  external: ['vscode'],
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

async function main() {
  if (watch) {
    const [extCtx, webCtx] = await Promise.all([
      context(extensionConfig),
      context(webviewConfig),
    ]);
    await Promise.all([extCtx.watch(), webCtx.watch()]);
    console.log('[esbuild] Watching for changes...');
  } else {
    await Promise.all([build(extensionConfig), build(webviewConfig)]);
    console.log('[esbuild] Build complete');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
