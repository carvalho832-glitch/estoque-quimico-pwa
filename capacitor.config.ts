import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'br.com.quimstock.app.qrteste',
  appName: 'QuimStock Teste',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
