import {
  test as base,
  expect,
  type ConsoleMessage,
  type Page,
  type Request,
  type Response,
} from '@playwright/test';
import { GuailuziPage } from './pom';

export interface RuntimeHealthMonitor {
  readonly detach: () => void;
  readonly getErrors: () => readonly string[];
  readonly assertClean: (label?: string) => void;
}

function formatConsoleError(msg: ConsoleMessage): string {
  const loc = msg.location();
  const source =
    loc.url.length > 0 ? ` (${loc.url}:${loc.lineNumber}:${loc.columnNumber})` : '';
  return `[console.error] ${msg.text()}${source}`;
}

export function attachRuntimeHealthMonitor(page: Page): RuntimeHealthMonitor {
  const errors: string[] = [];

  const onPageError = (err: Error): void => {
    errors.push(`[pageerror] ${err.stack ?? err.message}`);
  };

  const onConsole = (msg: ConsoleMessage): void => {
    if (msg.type() === 'error') {
      errors.push(formatConsoleError(msg));
    }
  };

  const onResponse = (res: Response): void => {
    if (res.status() >= 400) {
      errors.push(`[http ${res.status()}] ${res.request().method()} ${res.url()}`);
    }
  };

  const onRequestFailed = (req: Request): void => {
    const reason = req.failure()?.errorText ?? 'unknown';
    if (!reason.includes('ERR_ABORTED')) {
      errors.push(`[requestfailed] ${req.method()} ${req.url()} (${reason})`);
    }
  };

  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  page.on('response', onResponse);
  page.on('requestfailed', onRequestFailed);

  return {
    detach: (): void => {
      page.off('pageerror', onPageError);
      page.off('console', onConsole);
      page.off('response', onResponse);
      page.off('requestfailed', onRequestFailed);
    },
    getErrors: (): readonly string[] => [...errors],
    assertClean: (label?: string): void => {
      const prefix = label !== undefined ? `Runtime health errors during "${label}"` : 'Runtime health errors';
      expect(errors, `${prefix}:\n${errors.join('\n')}`).toEqual([]);
    },
  };
}

interface GuailuziFixtures {
  readonly runtimeHealth: RuntimeHealthMonitor;
  readonly app: GuailuziPage;
}

export const test = base.extend<GuailuziFixtures>({
  runtimeHealth: [
    async ({ page }, use, testInfo) => {
      const monitor = attachRuntimeHealthMonitor(page);
      try {
        await use(monitor);
      } finally {
        monitor.detach();
      }
      const collected = monitor.getErrors();
      if (collected.length > 0) {
        await testInfo.attach('runtime-health-errors', {
          body: collected.join('\n'),
          contentType: 'text/plain',
        });
      }
      monitor.assertClean(testInfo.title);
    },
    { auto: true },
  ],
  app: async ({ page }, use) => {
    const app = new GuailuziPage(page);
    await use(app);
  },
});

export { expect };
