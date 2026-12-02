// Same policy page as the web app's legal link.
export const LEGAL_URL = "https://cue.heyparley.app/privacy";

function webDocumentIdentity(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;

    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    return `${url.origin}${pathname}`;
  } catch {
    return null;
  }
}

const LEGAL_DOCUMENT_IDENTITY = webDocumentIdentity(LEGAL_URL);

export function isLegalDocumentUrl(value: string): boolean {
  const identity = webDocumentIdentity(value);
  return identity !== null && identity === LEGAL_DOCUMENT_IDENTITY;
}
