// Managed Firefox (Camoufox) launcher via Playwright's Juggler protocol.
// Unlike Chromium (CDP ws endpoint), Camoufox does not expose a connectable
// ws endpoint via CLI flags — the service holds the playwright.firefox instance
// and exposes control through API methods (newPage/navigate/evaluate/title/stop).
import { firefox, type Browser, type BrowserContext, type Page } from 'playwright';
import { CHROMIUM_DIR, getCamoucatPath } from '../config';
import { getLatestInstalledEngine } from '../engines/engineLayout';
import type { LaunchConfig } from '../profiles/profileManager';
import { buildCamoucatConfig, buildCamoucatEnv } from './camoucatConfig';

// resolveLaunchConfig passes the full LaunchConfig straight into startFirefox
// (browser.ts, preflight.ts); older callers pass only the subset below.
export type FirefoxStartOptions = Partial<LaunchConfig> & {
  profileId: string;
  startUrls?: string[];
  lang?: string;
};

/** Major version of the installed Camoucat engine for the claimed Firefox UA. */
function camoucatMajor(): number {
  try {
    const installed = getLatestInstalledEngine(CHROMIUM_DIR, 'camoucat');
    const match = /^(\d+)/.exec(installed?.version ?? '');
    if (match) return Number(match[1]);
  } catch {
    // Custom CAMOUCAT_PATH or a missing engine dir: use the current Camoucat line.
  }
  return 159;
}

export interface FirefoxPageResult {
  ok: boolean;
  error?: string;
  title?: string;
  url?: string;
  result?: unknown;
}

interface RunningFirefox {
  browser?: Browser;
  context?: BrowserContext;
  page: Page | null;
}

const running = new Map<string, RunningFirefox>();

export function isRunning(profileId: string): boolean {
  return running.has(profileId);
}

export function getRunningPage(profileId: string): Page | null {
  return running.get(profileId)?.page ?? null;
}

function toError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Launch a Camoufox (Firefox) instance for a profile and open a page.
 * Returns ok:true on success; ok:false with error otherwise.
 */
export async function startFirefox(opts: FirefoxStartOptions | Record<string, unknown> & { profileId: string }): Promise<FirefoxPageResult> {
  const o = opts as FirefoxStartOptions;
  const existing = running.get(o.profileId);
  if (existing) {
    return { ok: true, title: existing.page ? await existing.page.title().catch(() => '') : undefined };
  }

  const executable = getCamoucatPath();
  if (!executable) {
    return { ok: false, error: 'Camoucat not found (install the Camoucat core in Settings)' };
  }

  /*
   * The launched browser is tracked OUTSIDE the try so the catch can close it.
   *
   * `firefox.launch()` starts a real Camoufox process before `newContext()`/`newPage()` run, and
   * those can fail for reasons that have nothing to do with the process — a bad proxy, an invalid
   * locale, a profile directory the OS refuses. On that path the old code returned the error
   * immediately, so the process stayed alive holding its user-data directory lock while `running`
   * held no record of it: the next start for that profile failed with "profile already in use",
   * and the orphan survived until the app exited.
   */
  let launched: Browser | undefined;
  let launchedContext: BrowserContext | undefined;
  try {
    // Native Camoucat identity: the same profile seed/fingerprint that drives
    // Fury's persona is mapped onto CAMOU_CONFIG and read by the patched
    // Firefox in C++, so no JavaScript stealth extension is needed (or loaded)
    // for Firefox profiles. Persistent user-data-dir keeps cookies/session.
    const locale = o.lang ?? o.fingerprint?.lang ?? o.stealth?.locale ?? 'en-US';
    const timezone = o.timezone ?? o.fingerprint?.timezone ?? o.proxyTimezone ?? undefined;
    const camoucatConfig = buildCamoucatConfig(o, {
      locale,
      timezone,
      firefoxMajor: camoucatMajor(),
    });
    const camoucatEnv = buildCamoucatEnv(camoucatConfig, process.env, process.platform);
    const baseOptions = {
      executablePath: executable,
      headless: false,
      locale,
      timezoneId: timezone,
      env: camoucatEnv,
      proxy: o.proxyServer
        ? {
            server: o.proxyServer,
            username: o.proxyAuth?.username,
            password: o.proxyAuth?.password,
          }
        : undefined,
      firefoxUserPrefs: {
        'browser.startup.page': 0,
        'browser.shell.checkDefaultBrowser': false,
        'browser.aboutConfig.showWarning': false,
      },
    };

    // A persistent context keeps cookies/localStorage and the previous session
    // in the profile's own directory, exactly as the Chromium launcher does.
    const context = o.userDataDir
      ? await firefox.launchPersistentContext(o.userDataDir, baseOptions)
      : (() => { throw new Error('userDataDir is required for Camoucat'); })();
    launchedContext = context;
    launched = context.browser() ?? undefined;

    const page = context.pages()[0] ?? (await context.newPage());
    running.set(o.profileId, { browser: launched, context, page });

    // start_urls are convenience; not fatal if a navigation fails.
    if (o.startUrls?.length && page) {
      await page.goto(o.startUrls[0], { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
      for (const url of o.startUrls.slice(1)) {
        const p = await context.newPage().catch(() => null);
        if (p) await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
      }
    }

    return { ok: true, url: page.url() };
  } catch (err) {
    if (launchedContext) {
      try { await launchedContext.close(); } catch { /* ignore */ }
    } else if (launched) {
      try { await launched.close(); } catch { /* ignore */ }
    }
    return { ok: false, error: toError(err) };
  }
}

/** Navigate the profile's page to a URL. */
export async function navigate(profileId: string, url: string): Promise<FirefoxPageResult> {
  const rec = running.get(profileId);
  if (!rec || !rec.page) return { ok: false, error: 'profile not running' };
  try {
    await rec.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    return { ok: true, url: rec.page.url(), title: await rec.page.title().catch(() => '') };
  } catch (err) {
    return { ok: false, error: toError(err) };
  }
}

/** Evaluate a JavaScript expression in the profile's page. */
export async function evaluate(profileId: string, expression: string): Promise<FirefoxPageResult> {
  const rec = running.get(profileId);
  if (!rec || !rec.page) return { ok: false, error: 'profile not running' };
  try {
    const result = await rec.page.evaluate(expression);
    return { ok: true, result };
  } catch (err) {
    return { ok: false, error: toError(err) };
  }
}

/** Read the profile's page title. */
export async function getTitle(profileId: string): Promise<FirefoxPageResult> {
  const rec = running.get(profileId);
  if (!rec || !rec.page) return { ok: false, error: 'profile not running' };
  try {
    return { ok: true, title: await rec.page.title() };
  } catch (err) {
    return { ok: false, error: toError(err) };
  }
}

/** Stop the profile's Firefox instance. */
export async function stopFirefox(profileId: string): Promise<FirefoxPageResult> {
  const rec = running.get(profileId);
  if (!rec) return { ok: true };
  try {
    if (rec.context) await rec.context.close();
    else if (rec.browser) await rec.browser.close();
  } catch (err) {
    return { ok: false, error: toError(err) };
  } finally {
    running.delete(profileId);
  }
  return { ok: true };
}

/** Stop all running Firefox instances (graceful shutdown). */
export async function stopAllFirefox(): Promise<void> {
  for (const id of Array.from(running.keys())) {
    await stopFirefox(id);
  }
}
