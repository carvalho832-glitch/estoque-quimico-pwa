import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'br.com.quimstock.app.qr',
  appName: 'QuimStock QR',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
