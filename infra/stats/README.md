# Cue Stats Worker

Tiny Cloudflare Worker + D1 table for anonymous install pings (`POST /ping`) and token-protected stats reads (`GET /stats`). Stores no IPs, headers, prompts, or feature usage.

## One-time setup

```bash
cd infra/stats
npx wrangler d1 create cue-stats
# Paste the returned database_id into infra/stats/wrangler.jsonc
npx wrangler d1 migrations apply cue-stats --remote
openssl rand -hex 32 | tee ~/.config/cue/stats-token | npx wrangler secret put STATS_READ_TOKEN
npx wrangler deploy
```

## Check stats locally

```bash
node scripts/cue-stats.ts
```
