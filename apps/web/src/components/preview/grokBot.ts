/** xAI's Grok Bot web chat; it remembers the bot the user last opened. */
export const GROK_BOT_URL = "https://grok.com/bot";

/** A browser tab on the Grok Bot chat reads as its own app: no address bar, its own title. */
export function isGrokBotUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === "grok.com" &&
      (parsed.pathname === "/bot" || parsed.pathname.startsWith("/bot/"))
    );
  } catch {
    return false;
  }
}
