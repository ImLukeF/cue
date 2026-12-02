import { CUE_HOSTED_APP_URL } from "@t3tools/shared/cueIdentity";

/**
 * Where copied thread links point: the configured hosted app, else app.heyparley.app, as for prompt
 * links. Cue's default hosted URL is the site, which serves no threads.
 */
export function threadLinkOrigin(): string {
  return import.meta.env.VITE_HOSTED_APP_URL?.trim() || CUE_HOSTED_APP_URL;
}
