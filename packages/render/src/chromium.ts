import { type Browser, chromium } from 'playwright';

const LAUNCH_TIMEOUT_MS = 10_000;

export type Chromium = { browser: Browser; kill: () => Promise<void> };

// Over a pipe, not a browser server: through its WebSocket, a PDF of 20 MB takes 1.2 s more. Only the server has
// kill(), and close() waits 30 s for a hung browser: the process is killed here.
export async function launch(): Promise<Chromium> {
  const browser = await chromium.launch({
    // Chromium then refuses to start rather than run without its sandbox.
    chromiumSandbox: true,
    // By default the headless build rounds the advances of web fonts: lines end elsewhere than for users.
    args: ['--font-render-hinting=none'],
    handleSIGTERM: false,
    timeout: LAUNCH_TIMEOUT_MS,
  });
  try {
    const pid = await processOf(browser);
    return {
      browser,
      async kill() {
        // With its children: Playwright gives each browser a process group. Not once gone: the number may be reused.
        try {
          if (browser.isConnected()) process.kill(-pid, 'SIGKILL');
        } catch {
          // It has just died: Playwright does not know yet.
        }
        // Waits for the end of the process and the removal of its profile.
        await browser.close();
      },
    };
  } catch (error) {
    void browser.close();
    throw error;
  }
}

async function processOf(browser: Browser): Promise<number> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Chromium does not answer')), LAUNCH_TIMEOUT_MS);
  });
  const ask = async () => {
    const session = await browser.newBrowserCDPSession();
    const { processInfo } = await session.send('SystemInfo.getProcessInfo');
    const main = processInfo.find(({ type }) => type === 'browser');
    if (!main) throw new Error('Chromium does not tell its process');
    return main.id;
  };
  try {
    return await Promise.race([ask(), late]);
  } finally {
    clearTimeout(timer);
  }
}
