import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig(({ mode }) => {
  // Same flags as the web build: the shell env wins over .env* files at the repo root.
  const env = { ...loadEnv(mode, path('../'), 'NEXT_PUBLIC_'), ...process.env };
  return {
    root: path('./'),
    publicDir: path('../public'),
    plugins: [react()],
    define: {
      'process.env.NEXT_PUBLIC_RESULT_TEXTS': JSON.stringify(env.NEXT_PUBLIC_RESULT_TEXTS ?? ''),
      'process.env.NEXT_PUBLIC_ADS_ENABLED': JSON.stringify(env.NEXT_PUBLIC_ADS_ENABLED ?? ''),
      // iOS test ads, on by default in the app build: unset or "1" is on, any
      // other value (e.g. NEXT_PUBLIC_IOS_ADS=0) is off. Android ignores it
      // (src/ads/config.js), and the Next web build never defines it.
      'process.env.NEXT_PUBLIC_IOS_ADS': JSON.stringify((env.NEXT_PUBLIC_IOS_ADS ?? '1') === '1' ? '1' : ''),
      'process.env.NEXT_PUBLIC_PUSH_ENABLED': JSON.stringify(env.NEXT_PUBLIC_PUSH_ENABLED ?? ''),
      // Always off in the native app until store IAP is wired (docs/PRO.md):
      // the store builds must not sell Pro outside In-App Purchase.
      'process.env.NEXT_PUBLIC_PRO_PAYWALL': JSON.stringify(''),
      'process.env.NEXT_PUBLIC_PRO_EARLY_TYPES': JSON.stringify(env.NEXT_PUBLIC_PRO_EARLY_TYPES ?? ''),
      // The Pro sheet's Terms and Privacy links (each only when set).
      'process.env.NEXT_PUBLIC_TERMS_URL': JSON.stringify(env.NEXT_PUBLIC_TERMS_URL ?? ''),
      'process.env.NEXT_PUBLIC_PRIVACY_URL': JSON.stringify(env.NEXT_PUBLIC_PRIVACY_URL ?? ''),
      // The app never shows raw auth codes, even from a preview shell env.
      'process.env.NEXT_PUBLIC_VERCEL_ENV': JSON.stringify(''),
    },
    resolve: {
      alias: [
        { find: /.*\/platform\/Link(?:\.jsx)?$/, replacement: path('./Link.jsx') },
        { find: /.*\/platform\/navigation(?:\.js)?$/, replacement: path('./navigation.js') },
      ],
    },
    build: {
      outDir: path('../dist-mobile'),
      emptyOutDir: true,
    },
    server: { host: '127.0.0.1', port: 5173, strictPort: true },
  };
});
