import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const PREINSTALLED_BROWSERS_DIR = '/opt/ms-playwright';
const EXPECTED_HEADLESS_SHELL_REL = path.join(
  'chromium_headless_shell-1255',
  'chrome-headless-shell-linux64',
  'chrome-headless-shell',
);

function resolveChromiumExecutablePath(): string | undefined {
  const configuredBrowsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (
    configuredBrowsersPath &&
    fs.existsSync(path.join(configuredBrowsersPath, EXPECTED_HEADLESS_SHELL_REL))
  ) {
    return undefined;
  }

  const fallbackCandidates = [
    path.join(PREINSTALLED_BROWSERS_DIR, EXPECTED_HEADLESS_SHELL_REL),
    path.join(PREINSTALLED_BROWSERS_DIR, 'chromium-1255', 'chrome-linux64', 'chrome'),
    process.env.CHROME_EXECUTABLE,
    '/usr/bin/google-chrome',
  ];

  for (const candidate of fallbackCandidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

const chromiumExecutablePath = resolveChromiumExecutablePath();

export default defineConfig({
  testDir: './tests/e2e/browser',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(chromiumExecutablePath
          ? { launchOptions: { executablePath: chromiumExecutablePath } }
          : {}),
      },
    },
  ],
  webServer: {
    command: 'pnpm build && pnpm exec vite preview --host 127.0.0.1 --port 4173 --strictPort',
    cwd: import.meta.dirname,
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
