/**
 * Cue documents its environment variables as `CUE_*`, while the
 * code keeps upstream's `T3CODE_*` names. Entry points call this before
 * anything reads the environment: every `CUE_<NAME>` is copied to
 * `T3CODE_<NAME>`, and wins when both are set. See `docs/branding.md`.
 */
const CUE_ENV_PREFIX = "CUE_";
const T3CODE_ENV_PREFIX = "T3CODE_";

export function applyCueEnvAliases<Env extends Record<string, string | undefined>>(
  env: Env,
): Env {
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith(CUE_ENV_PREFIX) || value === undefined) continue;
    (env as Record<string, string | undefined>)[
      `${T3CODE_ENV_PREFIX}${name.slice(CUE_ENV_PREFIX.length)}`
    ] = value;
  }
  return env;
}
