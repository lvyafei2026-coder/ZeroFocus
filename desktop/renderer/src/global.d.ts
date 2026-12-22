export {};

declare global {
  interface Window {
    zeroFocusDesktop?: {
      getInfo: () => Promise<{
        version: string;
        platform: string;
        servicePort: number;
        packaged: boolean;
      }>;
      openPath?: (target: string) => Promise<{ ok: boolean; err?: string }>;
    };
  }
}
