/** Contexto efímero para navegación exclusivamente humana, sin sesión ni entrada automática. */
import { chromium, type Browser, type BrowserContext } from "playwright";

export interface ContextoManual {
  contexto: BrowserContext;
  cerrar(): Promise<void>;
}

export async function abrirContextoManual(opciones: { headless?: boolean } = {}): Promise<ContextoManual> {
  let browser: Browser;
  try {
    browser = await chromium.launch({ headless: opciones.headless ?? false });
  } catch (e) {
    if (!(e instanceof Error) || !/Executable doesn't exist|browserType\.launch/i.test(e.message)) throw e;
    browser = await chromium.launch({ headless: opciones.headless ?? false, channel: "chrome" });
  }
  try {
    const contexto = await browser.newContext();
    return { contexto, cerrar: async () => { await contexto.close().catch(() => undefined); await browser.close().catch(() => undefined); } };
  } catch (e) {
    await browser.close().catch(() => undefined);
    throw e;
  }
}
