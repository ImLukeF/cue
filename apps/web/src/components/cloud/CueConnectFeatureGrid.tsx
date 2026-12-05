import { BellIcon, GlobeIcon, LaptopIcon, ShieldCheckIcon } from "lucide-react";
import { T } from "gt-react";

import { cn } from "~/lib/utils";

/** Shared highlights of what Cue Connect unlocks across hosted web and in-app splashes. */
export function CueConnectFeatureGrid({ className }: { readonly className?: string }) {
  return (
    <ol className={cn("grid gap-2.5 text-left sm:grid-cols-2", className)}>
      <li className="rounded-xl border border-border/70 bg-background/80 p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <GlobeIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <T>Remote access, zero setup</T>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          <T>
            Reach your Mac and linked servers from any browser or phone over managed tunnels, with
            no Tailscale, port forwarding, or pairing links.
          </T>
        </p>
      </li>
      <li className="rounded-xl border border-border/70 bg-background/80 p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <BellIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <T>Push alerts when agents need you</T>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          <T>
            Get notified on web, iOS, or Android when a run finishes, hits an error, or waits for
            your approval.
          </T>
        </p>
      </li>
      <li className="rounded-xl border border-border/70 bg-background/80 p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <LaptopIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <T>Multi-machine sync &amp; fallback</T>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          <T>
            Sign in once to auto-discover every linked Mac or VPS and fall back seamlessly if LAN or
            Tailscale drops.
          </T>
        </p>
      </li>
      <li className="rounded-xl border border-border/70 bg-background/80 p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <ShieldCheckIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <T>Offline webhooks &amp; device approval</T>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          <T>
            Buffer automation webhooks for up to 24 hours while your Mac sleeps, with DPoP-bound
            auth and optional per-device approval.
          </T>
        </p>
      </li>
    </ol>
  );
}

export function CueConnectPrivacyNote({ className }: { readonly className?: string }) {
  return (
    <div
      className={cn(
        "rounded-xl border border-border/70 bg-muted/35 p-3 text-left text-xs leading-relaxed text-muted-foreground",
        className,
      )}
    >
      <span className="font-semibold text-foreground">
        <T>Local first:</T>
      </span>{" "}
      <T>
        Agents still run on your own hardware with your own subscriptions. Session tokens stay on
        your devices and regular WebSocket traffic connects directly to your machine.
      </T>
    </div>
  );
}
