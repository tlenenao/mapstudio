import { type Browser, type BrowserServer, chromium } from 'playwright';

const LAUNCH_TIMEOUT_MS = 10_000;

export type Chromium = { server: BrowserServer; browser: Browser };

// A browser server, because only it has kill(): close() waits 30 s for a hung browser.
export async function launch(onDisconnected: () => void): Promise<Chromium> {
  const server = await chromium.launchServer({
    host: '127.0.0.1',
    // Chromium then refuses to start rather than run without its sandbox.
    chromiumSandbox: true,
    // By default the headless build rounds the advances of web fonts: lines end elsewhere than for users.
    args: ['--font-render-hinting=none'],
    handleSIGTERM: false,
    timeout: LAUNCH_TIMEOUT_MS,
  });
  try {
    const browser = await chromium.connect(server.wsEndpoint(), { timeout: LAUNCH_TIMEOUT_MS });
    browser.on('disconnected', () => {
      onDisconnected();
      // Only the connection may be lost. Without effect on a Chromium that already exited.
      void server.kill();
    });
    return { server, browser };
  } catch (error) {
    await server.kill();
    throw error;
  }
}
