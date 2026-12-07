export interface CommunityThemeEntry {
  readonly id: string;
  readonly name: string;
  readonly author: string;
  readonly description: string;
  readonly appearance: "light" | "dark";
  readonly preview: {
    readonly canvas: string;
    readonly sidebar: string;
    readonly surface: string;
    readonly text: string;
    readonly muted: string;
    readonly accent: string;
    readonly border: string;
  };
  readonly json: Readonly<Record<string, unknown>>;
}

export interface CommunityPanelEntry {
  readonly id: string;
  readonly title: string;
  readonly author: string;
  readonly description: string;
  readonly recipePrompt: string;
  readonly html: string;
}

export const COMMUNITY_THEMES: ReadonlyArray<CommunityThemeEntry> = [
  {
    id: "midnight-obsidian",
    name: "Midnight Obsidian",
    author: "Cue",
    description: "True-black obsidian canvas with crisp hairline borders and soft ice-blue ink.",
    appearance: "dark",
    preview: {
      canvas: "#0a0b0e",
      sidebar: "#060709",
      surface: "#12141a",
      text: "#e6e9ef",
      muted: "#7c8496",
      accent: "#7aa2f7",
      border: "#1f232e",
    },
    json: {
      version: 1,
      name: "Midnight Obsidian",
      appearance: "dark",
      canvas: "#0a0b0e",
      accent: "#7aa2f7",
      colors: {
        sidebar: "#060709",
        surface: "#12141a",
        border: "#1f232e",
        text: "#e6e9ef",
        textMuted: "#7c8496",
      },
    },
  },
  {
    id: "warm-paper",
    name: "Warm Paper",
    author: "Cue",
    description:
      "Low-glare editorial cream paper with deep forest green actions for daylight sessions.",
    appearance: "light",
    preview: {
      canvas: "#f7f4ec",
      sidebar: "#ede9de",
      surface: "#fcfaf4",
      text: "#1e2420",
      muted: "#656d66",
      accent: "#245c43",
      border: "#ddd7c8",
    },
    json: {
      version: 1,
      name: "Warm Paper",
      appearance: "light",
      canvas: "#f7f4ec",
      accent: "#245c43",
      colors: {
        sidebar: "#ede9de",
        surface: "#fcfaf4",
        border: "#ddd7c8",
        text: "#1e2420",
        textMuted: "#656d66",
      },
    },
  },
  {
    id: "tokyo-glass",
    name: "Tokyo Glass",
    author: "Cue",
    description:
      "Deep indigo night palette inspired by Tokyo Night with luminous violet highlights.",
    appearance: "dark",
    preview: {
      canvas: "#16161e",
      sidebar: "#12121a",
      surface: "#1e202e",
      text: "#c8d3f5",
      muted: "#737aa2",
      accent: "#bb9af7",
      border: "#292e42",
    },
    json: {
      version: 1,
      name: "Tokyo Glass",
      appearance: "dark",
      canvas: "#16161e",
      accent: "#bb9af7",
      colors: {
        sidebar: "#12121a",
        surface: "#1e202e",
        border: "#292e42",
        text: "#c8d3f5",
        textMuted: "#737aa2",
      },
    },
  },
  {
    id: "nordic-frost",
    name: "Nordic Frost",
    author: "Cue",
    description: "Calm polar slate surfaces paired with muted frost cyan focus rings.",
    appearance: "dark",
    preview: {
      canvas: "#242933",
      sidebar: "#1e222a",
      surface: "#2e3440",
      text: "#e5e9f0",
      muted: "#8892a4",
      accent: "#88c0d0",
      border: "#3b4252",
    },
    json: {
      version: 1,
      name: "Nordic Frost",
      appearance: "dark",
      canvas: "#242933",
      accent: "#88c0d0",
      colors: {
        sidebar: "#1e222a",
        surface: "#2e3440",
        border: "#3b4252",
        text: "#e5e9f0",
        textMuted: "#8892a4",
      },
    },
  },
  {
    id: "gruvbox-espresso",
    name: "Gruvbox Espresso",
    author: "Cue",
    description: "Warm dark roast background with golden ochre accents and zero harsh blue light.",
    appearance: "dark",
    preview: {
      canvas: "#1d2021",
      sidebar: "#17191a",
      surface: "#282828",
      text: "#ebdbb2",
      muted: "#a89984",
      accent: "#fabd2f",
      border: "#3c3836",
    },
    json: {
      version: 1,
      name: "Gruvbox Espresso",
      appearance: "dark",
      canvas: "#1d2021",
      accent: "#fabd2f",
      colors: {
        sidebar: "#17191a",
        surface: "#282828",
        border: "#3c3836",
        text: "#ebdbb2",
        textMuted: "#a89984",
      },
    },
  },
  {
    id: "mint-terminal",
    name: "Mint Terminal",
    author: "Cue",
    description: "Minimalist charcoal dark theme with sharp emerald status accents.",
    appearance: "dark",
    preview: {
      canvas: "#101413",
      sidebar: "#0b0f0e",
      surface: "#171d1b",
      text: "#e2ece9",
      muted: "#7c918b",
      accent: "#34d399",
      border: "#222c29",
    },
    json: {
      version: 1,
      name: "Mint Terminal",
      appearance: "dark",
      canvas: "#101413",
      accent: "#34d399",
      colors: {
        sidebar: "#0b0f0e",
        surface: "#171d1b",
        border: "#222c29",
        text: "#e2ece9",
        textMuted: "#7c918b",
      },
    },
  },
];

export const COMMUNITY_PANELS: ReadonlyArray<CommunityPanelEntry> = [
  {
    id: "agent-pulse",
    title: "Agent Pulse",
    author: "Cue",
    description:
      "Compact live feed of active and recently updated threads with 1-click Peek or Jump.",
    recipePrompt:
      "Use cue_panel_list and cue_panel_write to create a custom right-sidebar panel called 'agent-pulse' titled 'Agent Pulse' that lists live threads via window.cue.listThreads(), highlights running/waiting threads first, and offers Peek (window.cue.peekThread) and Open (window.cue.openThread) buttons.",
    html: `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { padding: 12px; font-size: 13px; }
  .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
  .title { font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted-foreground); }
  .list { display: flex; flex-direction: column; gap: 6px; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--card); }
  .name { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 500; }
  .status { font-family: var(--font-mono); font-size: 11px; color: var(--muted-foreground); }
  .actions { display: flex; gap: 4px; }
  button { cursor: pointer; border: 1px solid var(--border); background: var(--background); color: var(--foreground); border-radius: 6px; padding: 3px 8px; font-size: 11px; }
  button:hover { background: var(--accent); }
</style>
</head>
<body>
  <div class="header"><span class="title">Active Threads</span><span class="status" id="count">0</span></div>
  <div class="list" id="list"></div>
  <script>
    async function render() {
      const threads = await window.cue.listThreads();
      const sorted = [...threads].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 15);
      document.getElementById("count").textContent = String(sorted.length);
      const list = document.getElementById("list");
      list.innerHTML = "";
      for (const t of sorted) {
        const row = document.createElement("div");
        row.className = "row";
        row.innerHTML = '<span class="name"></span><span class="status"></span><div class="actions"><button data-peek>Peek</button><button data-open>Open</button></div>';
        row.querySelector(".name").textContent = t.title || t.id;
        row.querySelector(".status").textContent = t.status;
        row.querySelector("[data-peek]").onclick = () => window.cue.peekThread(t.id, t.environmentId);
        row.querySelector("[data-open]").onclick = () => window.cue.openThread(t.id, t.environmentId);
        list.appendChild(row);
      }
    }
    window.cue.onUpdate(() => { void render(); });
    void render();
  </script>
</body>
</html>`,
  },
  {
    id: "scratchpad",
    title: "Thread Scratchpad",
    author: "Cue",
    description:
      "Fast per-thread markdown scratchpad persisted in localStorage right next to your agent.",
    recipePrompt:
      "Use cue_panel_list and cue_panel_write to create a custom right-sidebar panel called 'scratchpad' titled 'Scratchpad' with a clean full-height note editor that saves notes per threadId using window.cue.getContext() and localStorage.",
    html: `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body { height: 100%; }
  body { display: flex; flex-direction: column; padding: 12px; gap: 8px; box-sizing: border-box; }
  .meta { font-size: 11px; color: var(--muted-foreground); font-family: var(--font-mono); }
  textarea { flex: 1; width: 100%; box-sizing: border-box; resize: none; border-radius: 10px; border: 1px solid var(--border); background: var(--card); color: var(--foreground); padding: 10px; font-family: var(--font-mono); font-size: 12px; line-height: 1.5; outline: none; }
</style>
</head>
<body>
  <div class="meta" id="meta">Loading thread...</div>
  <textarea id="note" placeholder="Jot down commands, follow-ups, or links for this thread..."></textarea>
  <script>
    let key = "cue:scratchpad:default";
    const note = document.getElementById("note");
    const meta = document.getElementById("meta");
    async function sync(ctx) {
      const c = ctx || (await window.cue.getContext());
      key = "cue:scratchpad:" + c.threadId;
      meta.textContent = "Notes for thread " + c.threadId.slice(0, 8);
      try { note.value = localStorage.getItem(key) || ""; } catch {}
    }
    note.addEventListener("input", () => {
      try { localStorage.setItem(key, note.value); } catch {}
    });
    window.cue.onUpdate((ctx) => { void sync(ctx); });
    void sync();
  </script>
</body>
</html>`,
  },
  {
    id: "focus-timer",
    title: "Focus Timer",
    author: "Cue",
    description:
      "Minimalist 25-minute timer that pings you with a Cue toast when a focus block finishes.",
    recipePrompt:
      "Use cue_panel_list and cue_panel_write to create a custom right-sidebar panel called 'focus-timer' titled 'Focus Timer' with Start/Pause/Reset controls for a 25-minute countdown that calls window.cue.toast() when complete.",
    html: `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 220px; gap: 14px; padding: 20px; }
  .clock { font-family: var(--font-mono); font-size: 40px; font-weight: 600; letter-spacing: -0.03em; }
  .row { display: flex; gap: 8px; }
  button { cursor: pointer; border: 1px solid var(--border); background: var(--card); color: var(--foreground); border-radius: 8px; padding: 6px 14px; font-size: 12px; font-weight: 500; }
  button.primary { background: var(--primary); color: var(--primary-foreground); border-color: transparent; }
</style>
</head>
<body>
  <div class="clock" id="clock">25:00</div>
  <div class="row">
    <button class="primary" id="toggle">Start</button>
    <button id="reset">Reset</button>
  </div>
  <script>
    let remaining = 25 * 60;
    let timer = null;
    const clock = document.getElementById("clock");
    const toggle = document.getElementById("toggle");
    function draw() {
      const m = String(Math.floor(remaining / 60)).padStart(2, "0");
      const s = String(remaining % 60).padStart(2, "0");
      clock.textContent = m + ":" + s;
    }
    toggle.onclick = () => {
      if (timer) { clearInterval(timer); timer = null; toggle.textContent = "Start"; return; }
      toggle.textContent = "Pause";
      timer = setInterval(() => {
        remaining -= 1;
        draw();
        if (remaining <= 0) {
          clearInterval(timer); timer = null; toggle.textContent = "Start";
          window.cue.toast("Focus block complete", "Time for a quick break.", "success");
        }
      }, 1000);
    };
    document.getElementById("reset").onclick = () => {
      if (timer) { clearInterval(timer); timer = null; toggle.textContent = "Start"; }
      remaining = 25 * 60; draw();
    };
    draw();
  </script>
</body>
</html>`,
  },
];
