/**
 * The fonts of Arabic, Japanese and Chinese for a PDF made here (core docs/lineFonts.ts): the
 * API serves them (config.lineFonts on the server), fetched only when a document's text needs
 * one, then cached by the browser.
 */
import { setLineFontLoader } from '@archiyou/core/src/docs/lineFonts';

const API_BASE = (import.meta.env.SERVER_API_BASE_URL as string | undefined) ?? '';

export function installLineFonts(): void
{
  setLineFontLoader(async (file: string) =>
  {
    const res = await fetch(`${API_BASE}/fonts/lines/${encodeURIComponent(file)}`);
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    return res.arrayBuffer();
  });
}
