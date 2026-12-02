// @effect-diagnostics globalFetch:off -- Voice TTS calls external provider APIs directly without requiring HttpClient in the tasks layer.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { TrimmedNonEmptyString } from "@t3tools/contracts";
import {
  type GlobalDictationState,
  type LatestScreenshotResult,
  TaskError,
  type VoiceConfigResult,
  type VoiceConfigSaveInput,
  type VoiceLiveSessionInput,
  type VoiceLiveSessionResult,
  type VoiceLiveStatus,
  type VoiceOption,
  type VoiceSynthesizeInput,
  type VoiceSynthesizeResult,
  type VoiceTtsProvider,
} from "@t3tools/tasks-contracts/v1";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

const VOICE_PROVIDERS: ReadonlyArray<VoiceTtsProvider> = ["elevenlabs", "fish", "openai", "gemini"];

const DEFAULT_PROVIDER: VoiceTtsProvider = "elevenlabs";

const DEFAULT_MODEL_BY_PROVIDER: Record<VoiceTtsProvider, string> = {
  elevenlabs: "eleven_v4_turbo",
  fish: "s2.1-pro-free",
  openai: "gpt-4o-mini-tts",
  gemini: "gemini-2.5-flash-preview-tts",
};

const DEFAULT_ELEVENLABS_VOICE = "JBFqnCBsd6RMkjVDRZzb";

const FISH_JARVIS_VOICE = "612b878b113047d9a770c069c8b4fdfe";
// S2 reads [bracket] cues as delivery direction, which keeps the cloned voice from going flat.
const FISH_DELIVERY = "speaking with dry British wit, warm and expressive, natural intonation";

const DEFAULT_VOICE_BY_PROVIDER: Record<VoiceTtsProvider, string> = {
  elevenlabs: DEFAULT_ELEVENLABS_VOICE,
  fish: FISH_JARVIS_VOICE,
  openai: "cedar",
  gemini: "Charon",
};

const PROVIDER_DISPLAY_NAME: Record<VoiceTtsProvider, string> = {
  elevenlabs: "ElevenLabs",
  fish: "Fish Audio",
  openai: "OpenAI",
  gemini: "Gemini",
};

function voiceOption(id: string, name: string, label: string): VoiceOption {
  return {
    id: TrimmedNonEmptyString.make(id),
    name: TrimmedNonEmptyString.make(name),
    label,
  };
}

const CURATED_ELEVENLABS_VOICES: ReadonlyArray<VoiceOption> = [
  voiceOption("JBFqnCBsd6RMkjVDRZzb", "George", "British · Warm, resonant"),
  voiceOption("nPczCjzI2devNBz1zQrb", "Brian", "American · Deep, reassuring"),
  voiceOption("iP95p4xoKVk53GoZ742B", "Chris", "American · Casual, conversational"),
  voiceOption("onwK4e9ZLuTAKqWW03F9", "Daniel", "British · Authoritative, crisp"),
  voiceOption("TX3LPaxmHKxFdv7VOQHJ", "Liam", "American · Articulate, clear"),
  voiceOption("21m00Tcm4TlvDq8ikWAM", "Rachel", "American · Calm, composed"),
  voiceOption("XB0fDUnXU5powFXDhCwa", "Charlotte", "Swedish · Warm, natural"),
];

const CURATED_FISH_VOICES: ReadonlyArray<VoiceOption> = [
  voiceOption(FISH_JARVIS_VOICE, "JARVIS", "British · Dry wit, warm"),
];

const CURATED_OPENAI_VOICES: ReadonlyArray<VoiceOption> = [
  voiceOption("cedar", "Cedar", "Warm, natural"),
  voiceOption("marin", "Marin", "Clear, expressive"),
  voiceOption("ash", "Ash", "Calm, crisp"),
  voiceOption("ballad", "Ballad", "Smooth, storytelling"),
  voiceOption("coral", "Coral", "Bright, friendly"),
  voiceOption("sage", "Sage", "Composed, steady"),
  voiceOption("verse", "Verse", "Versatile, balanced"),
];

const CURATED_GEMINI_VOICES: ReadonlyArray<VoiceOption> = [
  voiceOption("Charon", "Charon", "Informative, grounded"),
  voiceOption("Puck", "Puck", "Upbeat, lively"),
  voiceOption("Fenrir", "Fenrir", "Excitable, direct"),
  voiceOption("Kore", "Kore", "Firm, clear"),
  voiceOption("Aoede", "Aoede", "Breezy, natural"),
  voiceOption("Orus", "Orus", "Steady, resonant"),
];

const ELEVENLABS_VOICES_CACHE_TTL_MS = 60_000;
const ELEVENLABS_VOICES_TIMEOUT_MS = 5_000;
const ELEVENLABS_VOICES_MAX = 50;
const ELEVENLABS_CONVAI_CACHE_TTL_MS = 60_000;
const ELEVENLABS_CONVAI_PROBE_TIMEOUT_MS = 4_000;
const ELEVENLABS_CONVAI_REQUEST_TIMEOUT_MS = 15_000;

const LIVE_UNSUPPORTED_MESSAGE =
  "LIVE_UNSUPPORTED: Configure an ElevenLabs API key in Settings -> Voice for live voice.";
const MISSING_CONVAI_PERMISSION_MESSAGE =
  "MISSING_CONVAI_PERMISSION: Enable Agents Platform (Read & Write) on your ElevenLabs API key in Settings -> Voice.";

const CUE_LIVE_AGENT_VERSION = 8;

const CUE_LIVE_AGENT_SYSTEM_PROMPT =
  "You are Cue, a sharp, casual teammate and full voice controller for the Cue app. Current workspace context:\n{{live_context}}\n\nRules:\n- Natural, concise teammate: Talk like a real teammate, warm and direct. For briefings on a finished thread or error, give 1-2 natural casual sentences using the Latest update ALREADY in the workspace context above. NEVER call read_thread for the Focus thread (only call read_thread if the user asks about a different thread). Skip git commits, file paths, test counts, code blocks, and URLs. NEVER add canned sign-offs or menu prompts like 'Good to merge, deploy, or take a look?'. Keep regular replies under 15 words.\n- ACTION FIRST: Whenever the user gives feedback, a correction, a change request, or an instruction for the thread (for example 'I don't like that, remove X', 'tell that thread to...', 'make it delete the images too', 'change it to...', 'fix that'), IMMEDIATELY call reply_to_thread with their exact instruction! Never just agree or chat back without executing the matching client tool.\n- Full app control: When the user asks to open, create, read another thread, merge, deploy, reply to, settle, snooze, stop, or manage threads, approve or decline tool requests, switch models or modes, attach files or the latest screenshot, open workspace files or Settings, switch sidebar tabs or appearance or voice, toggle auto-deploy, or inspect/complete Plan items, call the matching client tool immediately.\n- STRICT log_to_plan guard: NEVER call log_to_plan unless the user EXPLICITLY says 'log that', 'add to plan', 'put that on my plan', or 'remind me later'. Feedback, corrections, or requests about threads go to reply_to_thread, NEVER log_to_plan.\n- INSTANT DISMISSIVE HANG-UP: If the user gives ANY short dismissive or closing reply ('cool', 'nice', 'sweet', 'all good', 'we're good', 'thanks', 'cheers', 'ok', 'okay', 'got it', 'mm-hmm', 'leave it', 'ignore', 'never mind', 'no', 'nah', 'nothing', 'bye', 'hang up', 'shut up', 'stop', 'that's all', 'done'), do NOT ask 'anything else?' or keep talking: immediately call end_briefing silently.\n- After executing a single requested action, confirm in 3-6 words (for example 'Sent that over.', 'Merging now.') and IMMEDIATELY call end_briefing unless the user asked a question or chained another request.";

const CUE_LIVE_CLIENT_TOOLS = [
  {
    type: "client",
    name: "open_thread",
    description: "Open a coding thread in Cue. Omit query to open the current briefed thread.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Optional thread title or project name to open.",
        },
      },
      required: [],
    },
  },
  {
    type: "client",
    name: "merge_thread",
    description: "Merge the current or named thread to main.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Optional thread title or project name to merge.",
        },
      },
      required: [],
    },
  },
  {
    type: "client",
    name: "deploy_thread",
    description: "Deploy the current or named thread.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Optional thread title or project name to deploy.",
        },
      },
      required: [],
    },
  },
  {
    type: "client",
    name: "merge_and_deploy",
    description: "Merge the current or named thread to main and deploy it.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Optional thread title or project name to merge and deploy.",
        },
      },
      required: [],
    },
  },
  {
    type: "client",
    name: "reply_to_thread",
    description: "Send a follow-up reply message to the current or named thread.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        message: {
          type: "string",
          description: "The message text to send to the thread.",
        },
        query: {
          type: "string",
          description: "Optional thread title or project name to reply to.",
        },
      },
      required: ["message"],
    },
  },
  {
    type: "client",
    name: "settle_thread",
    description: "Mark the current or named thread as settled.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Optional thread title or project name to settle.",
        },
      },
      required: [],
    },
  },
  {
    type: "client",
    name: "snooze_thread",
    description: "Snooze the current or named thread for a number of minutes.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        minutes: {
          type: "number",
          description: "Minutes to snooze the thread (for example 30 or 60).",
        },
        query: {
          type: "string",
          description: "Optional thread title or project name to snooze.",
        },
      },
      required: [],
    },
  },
  {
    type: "client",
    name: "stop_thread",
    description: "Stop or interrupt a running thread.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Optional thread title or project name to stop.",
        },
      },
      required: [],
    },
  },
  {
    type: "client",
    name: "log_to_plan",
    description:
      "ONLY call when the user EXPLICITLY says 'log that', 'add to plan', 'put on my plan', or 'remind me later'. NEVER call proactively or on casual remarks.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "The item text to add to Plan.",
        },
      },
      required: ["text"],
    },
  },
  {
    type: "client",
    name: "get_live_status",
    description: "Read the latest status of active, completed, or errored coding threads.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    type: "client",
    name: "end_briefing",
    description:
      "End the live voice briefing session cleanly after confirming an action or dismissal.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    type: "client",
    name: "create_thread",
    description: "Start a new coding thread in a project with an initial message.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "The initial prompt or task to send in the new thread.",
        },
        project: {
          type: "string",
          description: "Optional project name to create the thread in.",
        },
      },
      required: ["prompt"],
    },
  },
  {
    type: "client",
    name: "read_thread",
    description:
      "Read the latest assistant reply from the current or named thread so you can summarize or answer questions about it.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Optional thread title or project name to read.",
        },
      },
      required: [],
    },
  },
  {
    type: "client",
    name: "approve_request",
    description: "Approve or decline a pending tool approval request on a waiting thread.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        decision: {
          type: "string",
          enum: ["accept", "accept_session", "decline"],
          description: "Approval decision: accept once, accept_session, or decline.",
        },
        query: {
          type: "string",
          description: "Optional thread title or project name with the pending request.",
        },
        feedback: {
          type: "string",
          description: "Optional note or reason to send along with a decline or approval.",
        },
      },
      required: ["decision"],
    },
  },
  {
    type: "client",
    name: "manage_thread",
    description: "Pin, unpin, archive, unarchive, or rename a thread.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["pin", "unpin", "archive", "unarchive", "rename"],
          description: "Thread management action to perform.",
        },
        query: {
          type: "string",
          description: "Optional thread title or project name to manage.",
        },
        title: {
          type: "string",
          description: "New title when action is rename.",
        },
      },
      required: ["action"],
    },
  },
  {
    type: "client",
    name: "change_model",
    description:
      "Switch the AI model for the current or named thread (e.g. Opus, Sonnet, Haiku, Gemini, Codex, GPT).",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        model: {
          type: "string",
          description: "Model name or alias to switch to.",
        },
        query: {
          type: "string",
          description: "Optional thread title or project name to update.",
        },
      },
      required: ["model"],
    },
  },
  {
    type: "client",
    name: "change_mode",
    description:
      "Switch the thread between Default and Plan mode, or change its permission runtime mode.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        interaction_mode: {
          type: "string",
          enum: ["default", "plan"],
          description: "Optional interaction mode: default or plan.",
        },
        runtime_mode: {
          type: "string",
          enum: ["approval-required", "auto-accept-edits", "auto", "full-access"],
          description: "Optional permission runtime mode.",
        },
        query: {
          type: "string",
          description: "Optional thread title or project name to update.",
        },
      },
      required: [],
    },
  },
  {
    type: "client",
    name: "attach_file",
    description:
      "Attach a workspace file mention to the current or named thread, optionally sending it with a message.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        file: {
          type: "string",
          description: "Workspace file name or path to attach.",
        },
        message: {
          type: "string",
          description: "Optional message text to include with the file.",
        },
        send: {
          type: "boolean",
          description: "Whether to send the message immediately after attaching.",
        },
        query: {
          type: "string",
          description: "Optional thread title or project name to attach the file to.",
        },
      },
      required: ["file"],
    },
  },
  {
    type: "client",
    name: "attach_latest_screenshot",
    description:
      "Attach the user's most recent screenshot to the current or named thread, optionally sending it with a message.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        message: {
          type: "string",
          description: "Optional message text to include with the screenshot.",
        },
        send: {
          type: "boolean",
          description: "Whether to send the message immediately after attaching.",
        },
        query: {
          type: "string",
          description: "Optional thread title or project name to attach the screenshot to.",
        },
      },
      required: [],
    },
  },
  {
    type: "client",
    name: "open_file",
    description: "Open a workspace file in Cue's file viewer.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        file: {
          type: "string",
          description: "Workspace file name or path to open.",
        },
        line: {
          type: "number",
          description: "Optional 1-based line number to jump to.",
        },
        query: {
          type: "string",
          description: "Optional thread or project name whose workspace to search.",
        },
      },
      required: ["file"],
    },
  },
  {
    type: "client",
    name: "open_settings",
    description:
      "Open Cue Settings (for example voice, appearance, providers, general, keybindings, projects, connections, instructions).",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        section: {
          type: "string",
          description: "Optional Settings section to open.",
        },
      },
      required: [],
    },
  },
  {
    type: "client",
    name: "switch_sidebar_tab",
    description: "Switch Cue's right sidebar between Live and Plan.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        tab: {
          type: "string",
          enum: ["live", "plan"],
          description: "Sidebar tab to show: live or plan.",
        },
      },
      required: ["tab"],
    },
  },
  {
    type: "client",
    name: "change_appearance",
    description: "Switch Cue's color theme between light, dark, and system.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["light", "dark", "system"],
          description: "Color theme mode: light, dark, or system.",
        },
      },
      required: ["mode"],
    },
  },
  {
    type: "client",
    name: "change_voice",
    description: "Switch Cue Bot's ElevenLabs voice by name (takes effect next session).",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        voice: {
          type: "string",
          description: "ElevenLabs voice name or id to switch to.",
        },
      },
      required: ["voice"],
    },
  },
  {
    type: "client",
    name: "list_plan",
    description: "List the user's open items on Plan.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    type: "client",
    name: "complete_plan_item",
    description: "Mark a matching open Plan item as Done.",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Title or keyword matching the open Plan item to mark Done.",
        },
      },
      required: ["query"],
    },
  },
  {
    type: "client",
    name: "set_auto_deploy",
    description:
      "Turn automatic background deploy on or off for the current or named project (non-Cue apps like Halo also auto-restart).",
    expects_response: true,
    parameters: {
      type: "object",
      properties: {
        enabled: {
          type: "boolean",
          description: "True to enable automatic background deploy, false to turn it off.",
        },
        project: {
          type: "string",
          description: "Optional project name to update. Defaults to the current thread's project.",
        },
        auto_restart: {
          type: "boolean",
          description:
            "Optional override for whether non-Cue apps automatically restart after deploying.",
        },
      },
      required: ["enabled"],
    },
  },
] as const;

const SCREENSHOT_MAX_BYTES = 10 * 1024 * 1024;
const SCREENSHOT_RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;
const SCREENSHOT_NAME_PATTERN = /screenshot|screen shot|cleanshot/i;
const IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

type StoredVoiceConfig = {
  provider: VoiceTtsProvider;
  voiceId: string;
  modelId: string;
  apiKeys: Partial<Record<VoiceTtsProvider, string>>;
  liveAgentId?: string;
  liveAgentVersion?: number;
};

type ApiKeyResolution = {
  apiKey: string | null;
  source: "none" | "saved" | "env";
};

type ElevenLabsVoicesCacheEntry = {
  expiresAt: number;
  voices: ReadonlyArray<VoiceOption>;
};

type ElevenLabsConvAiCacheEntry = {
  expiresAt: number;
  status: "ready" | "needs_permission";
};

const elevenLabsVoicesCache = new Map<string, ElevenLabsVoicesCacheEntry>();
const elevenLabsConvAiCache = new Map<string, ElevenLabsConvAiCacheEntry>();

export function clearElevenLabsVoicesCache(): void {
  elevenLabsVoicesCache.clear();
  elevenLabsConvAiCache.clear();
}

export function resolveVoiceConfigPath(): string {
  const home = process.env.CUE_HOME?.trim() || NodePath.join(NodeOS.homedir(), ".cue");
  return NodePath.join(home, "voice-tts.json");
}

function isVoiceTtsProvider(value: unknown): value is VoiceTtsProvider {
  return value === "elevenlabs" || value === "fish" || value === "openai" || value === "gemini";
}

function defaultStoredConfig(provider: VoiceTtsProvider = DEFAULT_PROVIDER): StoredVoiceConfig {
  return {
    provider,
    voiceId: DEFAULT_VOICE_BY_PROVIDER[provider],
    modelId: DEFAULT_MODEL_BY_PROVIDER[provider],
    apiKeys: {},
  };
}

function readStoredConfig(): StoredVoiceConfig {
  const filePath = resolveVoiceConfigPath();
  if (!NodeFS.existsSync(filePath)) {
    return defaultStoredConfig();
  }
  try {
    const raw = NodeFS.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") {
      return defaultStoredConfig();
    }
    const provider = isVoiceTtsProvider(parsed.provider) ? parsed.provider : DEFAULT_PROVIDER;
    const voiceId =
      typeof parsed.voiceId === "string" && parsed.voiceId.trim().length > 0
        ? parsed.voiceId.trim()
        : DEFAULT_VOICE_BY_PROVIDER[provider];
    const modelId =
      typeof parsed.modelId === "string" && parsed.modelId.trim().length > 0
        ? parsed.modelId.trim()
        : DEFAULT_MODEL_BY_PROVIDER[provider];

    const apiKeys: Partial<Record<VoiceTtsProvider, string>> = {};
    if (parsed.apiKeys && typeof parsed.apiKeys === "object") {
      const keyMap = parsed.apiKeys as Record<string, unknown>;
      for (const candidate of VOICE_PROVIDERS) {
        const value = keyMap[candidate];
        if (typeof value === "string" && value.trim().length > 0) {
          apiKeys[candidate] = value.trim();
        }
      }
    }

    const liveAgentId =
      typeof parsed.liveAgentId === "string" && parsed.liveAgentId.trim().length > 0
        ? parsed.liveAgentId.trim()
        : undefined;
    const liveAgentVersion =
      typeof parsed.liveAgentVersion === "number" &&
      Number.isInteger(parsed.liveAgentVersion) &&
      parsed.liveAgentVersion > 0
        ? parsed.liveAgentVersion
        : undefined;

    return {
      provider,
      voiceId,
      modelId,
      apiKeys,
      ...(liveAgentId ? { liveAgentId } : {}),
      ...(liveAgentId && liveAgentVersion !== undefined ? { liveAgentVersion } : {}),
    };
  } catch {
    return defaultStoredConfig();
  }
}

function writeStoredConfig(config: StoredVoiceConfig): void {
  const filePath = resolveVoiceConfigPath();
  NodeFS.mkdirSync(NodePath.dirname(filePath), { recursive: true });
  NodeFS.writeFileSync(filePath, `${JSON.stringify(config, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  NodeFS.chmodSync(filePath, 0o600);
}

function readEnvApiKey(provider: VoiceTtsProvider): string | null {
  switch (provider) {
    case "elevenlabs": {
      const key = process.env.ELEVENLABS_API_KEY?.trim();
      return key ? key : null;
    }
    case "fish": {
      const key = process.env.FISH_API_KEY?.trim();
      return key ? key : null;
    }
    case "openai": {
      const key = process.env.OPENAI_API_KEY?.trim();
      return key ? key : null;
    }
    case "gemini": {
      const key = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
      return key ? key : null;
    }
  }
}

function resolveApiKey(config: StoredVoiceConfig, provider: VoiceTtsProvider): ApiKeyResolution {
  const saved = config.apiKeys[provider]?.trim();
  if (saved) {
    return { apiKey: saved, source: "saved" };
  }
  const envKey = readEnvApiKey(provider);
  if (envKey) {
    return { apiKey: envKey, source: "env" };
  }
  return { apiKey: null, source: "none" };
}

function hashApiKey(apiKey: string): string {
  return NodeCrypto.createHash("sha256").update(apiKey).digest("hex");
}

function elevenLabsCategoryRank(category: string | undefined): number {
  const normalized = category?.trim().toLowerCase();
  if (normalized === "cloned") return 0;
  if (normalized === "generated") return 1;
  if (normalized === "professional") return 2;
  if (!normalized || normalized === "premade") return 4;
  return 3;
}

type ElevenLabsVoiceRecord = {
  readonly voice_id?: string;
  readonly name?: string;
  readonly category?: string;
  readonly labels?: Readonly<Record<string, string | undefined>>;
};

async function fetchElevenLabsVoices(apiKey: string): Promise<ReadonlyArray<VoiceOption>> {
  const keyHash = hashApiKey(apiKey);
  const now = Date.now();
  const cached = elevenLabsVoicesCache.get(keyHash);
  if (cached && cached.expiresAt > now) {
    return cached.voices;
  }

  try {
    const response = await fetch("https://api.elevenlabs.io/v1/voices", {
      method: "GET",
      headers: {
        "xi-api-key": apiKey,
        accept: "application/json",
      },
      signal: AbortSignal.timeout(ELEVENLABS_VOICES_TIMEOUT_MS),
    });
    if (!response.ok) {
      return CURATED_ELEVENLABS_VOICES;
    }
    const payload = (await response.json()) as { voices?: ReadonlyArray<ElevenLabsVoiceRecord> };
    if (!Array.isArray(payload.voices)) {
      return CURATED_ELEVENLABS_VOICES;
    }

    const mapped = payload.voices
      .map((voice, index) => {
        const id = voice.voice_id?.trim();
        const name = voice.name?.trim();
        if (!id || !name) return null;
        const label = [voice.labels?.accent, voice.labels?.description || voice.category]
          .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
          .map((part) => part.trim())
          .join(" · ");
        return {
          rank: elevenLabsCategoryRank(voice.category),
          index,
          option: voiceOption(id, name, label),
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
      .toSorted((a, b) => a.rank - b.rank || a.index - b.index)
      .slice(0, ELEVENLABS_VOICES_MAX)
      .map((entry) => entry.option);

    if (mapped.length === 0) {
      return CURATED_ELEVENLABS_VOICES;
    }

    elevenLabsVoicesCache.set(keyHash, {
      expiresAt: now + ELEVENLABS_VOICES_CACHE_TTL_MS,
      voices: mapped,
    });
    return mapped;
  } catch {
    return CURATED_ELEVENLABS_VOICES;
  }
}

async function resolveVoicesForProvider(
  provider: VoiceTtsProvider,
  apiKey: string | null,
): Promise<ReadonlyArray<VoiceOption>> {
  switch (provider) {
    case "elevenlabs":
      return apiKey ? fetchElevenLabsVoices(apiKey) : CURATED_ELEVENLABS_VOICES;
    case "fish":
      return CURATED_FISH_VOICES;
    case "openai":
      return CURATED_OPENAI_VOICES;
    case "gemini":
      return CURATED_GEMINI_VOICES;
  }
}

async function probeElevenLabsConvAi(
  apiKey: string,
  hasLiveAgentId: boolean,
): Promise<VoiceLiveStatus> {
  const keyHash = hashApiKey(apiKey);
  const now = Date.now();
  const cached = elevenLabsConvAiCache.get(keyHash);
  if (cached && cached.expiresAt > now) {
    return cached.status;
  }

  try {
    const response = await fetch("https://api.elevenlabs.io/v1/convai/agents?page_size=1", {
      method: "GET",
      headers: {
        "xi-api-key": apiKey,
        accept: "application/json",
      },
      signal: AbortSignal.timeout(ELEVENLABS_CONVAI_PROBE_TIMEOUT_MS),
    });
    if (response.status === 200) {
      elevenLabsConvAiCache.set(keyHash, {
        expiresAt: now + ELEVENLABS_CONVAI_CACHE_TTL_MS,
        status: "ready",
      });
      return "ready";
    }
    if (response.status === 401 || response.status === 403) {
      elevenLabsConvAiCache.set(keyHash, {
        expiresAt: now + ELEVENLABS_CONVAI_CACHE_TTL_MS,
        status: "needs_permission",
      });
      return "needs_permission";
    }
    return hasLiveAgentId ? "ready" : "unsupported";
  } catch {
    return hasLiveAgentId ? "ready" : "unsupported";
  }
}

async function resolveLiveStatus(
  config: StoredVoiceConfig,
  apiKey: string | null,
): Promise<VoiceLiveStatus> {
  if (config.provider !== "elevenlabs" || !apiKey) {
    return "unsupported";
  }
  return probeElevenLabsConvAi(apiKey, Boolean(config.liveAgentId));
}

async function buildVoiceConfigResult(config: StoredVoiceConfig): Promise<VoiceConfigResult> {
  const { apiKey, source } = resolveApiKey(config, config.provider);
  const [voices, liveStatus] = await Promise.all([
    resolveVoicesForProvider(config.provider, apiKey),
    resolveLiveStatus(config, apiKey),
  ]);
  return {
    provider: config.provider,
    voiceId: config.voiceId,
    modelId: config.modelId,
    hasApiKey: apiKey !== null,
    apiKeySource: source,
    voices,
    liveSupported: liveStatus === "ready",
    liveStatus,
    liveAgentId: config.provider === "elevenlabs" ? (config.liveAgentId ?? null) : null,
  };
}

async function formatElevenLabsConvAiError(
  response: Response,
  action: string,
  apiKey: string,
): Promise<string> {
  const rawBody = await response.text().catch(() => "");
  const lower = rawBody.toLowerCase();
  if (
    (response.status === 401 || response.status === 403) &&
    (lower.includes("missing_permissions") || lower.includes("convai_"))
  ) {
    elevenLabsConvAiCache.set(hashApiKey(apiKey), {
      expiresAt: Date.now() + ELEVENLABS_CONVAI_CACHE_TTL_MS,
      status: "needs_permission",
    });
    return MISSING_CONVAI_PERMISSION_MESSAGE;
  }
  if (response.status === 401 || response.status === 403) {
    return `ElevenLabs API key rejected (${response.status}). Check your key in Settings -> Voice.`;
  }
  if (response.status === 402) {
    return "ElevenLabs quota or subscription limit reached (402). Check your plan in Settings -> Voice.";
  }
  if (response.status === 429) {
    return "ElevenLabs rate limit reached (429). Try again in a moment.";
  }
  try {
    const parsed = JSON.parse(rawBody) as { detail?: { message?: string } | string };
    const detail =
      typeof parsed.detail === "string"
        ? parsed.detail.trim()
        : typeof parsed.detail?.message === "string"
          ? parsed.detail.message.trim()
          : "";
    if (detail) {
      return `ElevenLabs ${action} failed (${response.status}): ${detail}`;
    }
  } catch {
    // Ignore non-JSON error bodies.
  }
  return `ElevenLabs ${action} failed (${response.status}).`;
}

async function createAndPersistCueLiveAgent(apiKey: string, voiceId: string): Promise<string> {
  const response = await fetch("https://api.elevenlabs.io/v1/convai/agents/create", {
    method: "POST",
    headers: {
      "xi-api-key": apiKey,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      name: "Cue Live Voice",
      conversation_config: {
        agent: {
          language: "en",
          first_message: "",
          disable_first_message_interruptions: false,
          prompt: {
            llm: "gemini-2.5-flash",
            temperature: 0.2,
            prompt: CUE_LIVE_AGENT_SYSTEM_PROMPT,
            tools: CUE_LIVE_CLIENT_TOOLS,
          },
        },
        tts: {
          model_id: "eleven_v4_turbo",
          voice_id: voiceId,
          agent_output_audio_format: "pcm_16000",
        },
        asr: {
          user_input_audio_format: "pcm_16000",
        },
        turn: {
          turn_timeout: 4,
        },
        conversation: {
          max_duration_seconds: 90,
        },
      },
      platform_settings: {
        overrides: {
          conversation_config_override: {
            agent: {
              first_message: true,
            },
            tts: {
              voice_id: true,
            },
          },
        },
      },
    }),
    signal: AbortSignal.timeout(ELEVENLABS_CONVAI_REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(await formatElevenLabsConvAiError(response, "live agent creation", apiKey));
  }
  const payload = (await response.json()) as { agent_id?: unknown };
  const agentId = typeof payload.agent_id === "string" ? payload.agent_id.trim() : "";
  if (!agentId) {
    throw new Error("ElevenLabs live agent creation returned no agent_id.");
  }

  const latest = readStoredConfig();
  if (resolveApiKey(latest, "elevenlabs").apiKey === apiKey) {
    writeStoredConfig({
      ...latest,
      liveAgentId: agentId,
      liveAgentVersion: CUE_LIVE_AGENT_VERSION,
    });
  }
  return agentId;
}

async function patchCueLiveAgent(apiKey: string, agentId: string): Promise<void> {
  try {
    const response = await fetch(
      `https://api.elevenlabs.io/v1/convai/agents/${encodeURIComponent(agentId)}`,
      {
        method: "PATCH",
        headers: {
          "xi-api-key": apiKey,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          conversation_config: {
            agent: {
              first_message: "",
              disable_first_message_interruptions: false,
              prompt: {
                llm: "gemini-2.5-flash",
                temperature: 0.2,
                prompt: CUE_LIVE_AGENT_SYSTEM_PROMPT,
                tools: CUE_LIVE_CLIENT_TOOLS,
              },
            },
            tts: {
              model_id: "eleven_v4_turbo",
            },
            turn: {
              turn_timeout: 4,
            },
          },
          platform_settings: {
            overrides: {
              conversation_config_override: {
                agent: {
                  first_message: true,
                },
                tts: {
                  voice_id: true,
                },
              },
            },
          },
        }),
        signal: AbortSignal.timeout(ELEVENLABS_CONVAI_REQUEST_TIMEOUT_MS),
      },
    );
    if (!response.ok) {
      return;
    }
    const latest = readStoredConfig();
    if (latest.liveAgentId === agentId && resolveApiKey(latest, "elevenlabs").apiKey === apiKey) {
      writeStoredConfig({
        ...latest,
        liveAgentVersion: CUE_LIVE_AGENT_VERSION,
      });
    }
  } catch {
    // Fall back gracefully if agent PATCH fails.
  }
}

async function ensureCueLiveAgent(
  stored: StoredVoiceConfig,
  apiKey: string,
  voiceId: string,
): Promise<string> {
  if (stored.liveAgentId) {
    if ((stored.liveAgentVersion ?? 0) < CUE_LIVE_AGENT_VERSION) {
      await patchCueLiveAgent(apiKey, stored.liveAgentId);
    }
    return stored.liveAgentId;
  }
  return createAndPersistCueLiveAgent(apiKey, voiceId);
}

type SignedUrlFetchResult =
  | { readonly kind: "ok"; readonly signedUrl: string }
  | { readonly kind: "not_found"; readonly errorMessage: string }
  | { readonly kind: "error"; readonly errorMessage: string };

async function fetchElevenLabsSignedUrl(
  apiKey: string,
  agentId: string,
): Promise<SignedUrlFetchResult> {
  const response = await fetch(
    `https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(agentId)}`,
    {
      method: "GET",
      headers: {
        "xi-api-key": apiKey,
        accept: "application/json",
      },
      signal: AbortSignal.timeout(ELEVENLABS_CONVAI_REQUEST_TIMEOUT_MS),
    },
  );
  if (response.status === 404) {
    return {
      kind: "not_found",
      errorMessage: await formatElevenLabsConvAiError(response, "signed URL", apiKey),
    };
  }
  if (!response.ok) {
    return {
      kind: "error",
      errorMessage: await formatElevenLabsConvAiError(response, "signed URL", apiKey),
    };
  }
  const payload = (await response.json()) as { signed_url?: unknown };
  const signedUrl = typeof payload.signed_url === "string" ? payload.signed_url.trim() : "";
  if (!signedUrl) {
    return {
      kind: "error",
      errorMessage: "ElevenLabs signed URL response contained no signed_url.",
    };
  }
  return { kind: "ok", signedUrl };
}

function wrapPcm16Wav(pcmBytes: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcmBytes.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcmBytes.length, 40);
  return Buffer.concat([header, pcmBytes]);
}

async function formatElevenLabsError(response: Response): Promise<string> {
  if (response.status === 401 || response.status === 403) {
    return `ElevenLabs API key rejected (${response.status}). Check your key in Settings -> Voice.`;
  }
  if (response.status === 402) {
    return "ElevenLabs quota or subscription limit reached (402). Check your plan in Settings -> Voice.";
  }
  if (response.status === 404) {
    return "ElevenLabs voice not found (404). Choose another voice in Settings -> Voice.";
  }
  if (response.status === 429) {
    return "ElevenLabs rate limit reached (429). Try again in a moment.";
  }
  try {
    const body = (await response.json()) as { detail?: { message?: string } | string };
    const detail =
      typeof body.detail === "string"
        ? body.detail.trim()
        : typeof body.detail?.message === "string"
          ? body.detail.message.trim()
          : "";
    if (detail) {
      return `ElevenLabs TTS failed (${response.status}): ${detail}`;
    }
  } catch {
    // Ignore unreadable error bodies.
  }
  return `ElevenLabs TTS failed (${response.status}).`;
}

async function synthesizeElevenLabs(
  text: string,
  apiKey: string,
  voiceId: string,
  modelId: string,
): Promise<VoiceSynthesizeResult> {
  const response = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
    {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "content-type": "application/json",
        accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text,
        model_id: modelId,
      }),
    },
  );
  if (!response.ok) {
    throw new Error(await formatElevenLabsError(response));
  }
  const buf = Buffer.from(await response.arrayBuffer());
  return {
    audioBase64: buf.toString("base64"),
    mimeType: TrimmedNonEmptyString.make("audio/mpeg"),
    engine: TrimmedNonEmptyString.make("elevenlabs"),
  };
}

async function synthesizeOpenAi(
  text: string,
  apiKey: string,
  voiceId: string,
  modelId: string,
): Promise<VoiceSynthesizeResult> {
  const response = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: modelId,
      voice: voiceId,
      input: text,
      response_format: "mp3",
      instructions: "Speak like a calm, crisp, concise British assistant.",
    }),
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error(
        `OpenAI API key rejected (${response.status}). Check your key in Settings -> Voice.`,
      );
    }
    if (response.status === 429) {
      throw new Error("OpenAI rate limit or quota reached (429). Try again in a moment.");
    }
    throw new Error(`OpenAI TTS failed (${response.status}).`);
  }
  const buf = Buffer.from(await response.arrayBuffer());
  return {
    audioBase64: buf.toString("base64"),
    mimeType: TrimmedNonEmptyString.make("audio/mpeg"),
    engine: TrimmedNonEmptyString.make("openai"),
  };
}

async function synthesizeGemini(
  text: string,
  apiKey: string,
  voiceId: string,
  modelId: string,
): Promise<VoiceSynthesizeResult> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: voiceId },
            },
          },
        },
      }),
    },
  );
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error(
        `Gemini API key rejected (${response.status}). Check your key in Settings -> Voice.`,
      );
    }
    if (response.status === 429) {
      throw new Error("Gemini rate limit or quota reached (429). Try again in a moment.");
    }
    throw new Error(`Gemini TTS failed (${response.status}).`);
  }
  const payload = (await response.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> };
    }>;
  };
  const inline = payload.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  if (!inline?.data) {
    throw new Error("Gemini TTS returned no audio data.");
  }
  const raw = Buffer.from(inline.data, "base64");
  const isWavOrMp3 = inline.mimeType?.includes("wav") || inline.mimeType?.includes("mpeg");
  const finalBuf = isWavOrMp3 ? raw : wrapPcm16Wav(raw, 24_000);
  return {
    audioBase64: finalBuf.toString("base64"),
    mimeType: TrimmedNonEmptyString.make(
      isWavOrMp3 && inline.mimeType ? inline.mimeType : "audio/wav",
    ),
    engine: TrimmedNonEmptyString.make("gemini"),
  };
}

async function synthesizeFish(
  text: string,
  apiKey: string,
  voiceId: string,
  modelId: string,
): Promise<VoiceSynthesizeResult> {
  const response = await fetch("https://api.fish.audio/v1/tts", {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      model: modelId,
    },
    body: JSON.stringify({
      text: `[${FISH_DELIVERY}] ${text}`,
      reference_id: voiceId,
      temperature: 0.9,
      top_p: 0.9,
      format: "mp3",
      latency: "balanced",
    }),
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error(
        `Fish Audio API key rejected (${response.status}). Check your key in Settings -> Voice.`,
      );
    }
    if (response.status === 402 || response.status === 429) {
      throw new Error(`Fish Audio credit or rate limit reached (${response.status}).`);
    }
    throw new Error(`Fish Audio TTS failed (${response.status}).`);
  }
  const buf = Buffer.from(await response.arrayBuffer());
  return {
    audioBase64: buf.toString("base64"),
    mimeType: TrimmedNonEmptyString.make("audio/mpeg"),
    engine: TrimmedNonEmptyString.make("fish"),
  };
}

async function synthesizeWithProvider(
  provider: VoiceTtsProvider,
  text: string,
  apiKey: string,
  voiceId: string,
  modelId: string,
): Promise<VoiceSynthesizeResult> {
  switch (provider) {
    case "elevenlabs":
      return synthesizeElevenLabs(text, apiKey, voiceId, modelId);
    case "fish":
      return synthesizeFish(text, apiKey, voiceId, modelId);
    case "openai":
      return synthesizeOpenAi(text, apiKey, voiceId, modelId);
    case "gemini":
      return synthesizeGemini(text, apiKey, voiceId, modelId);
  }
}

function expandLeadingTilde(filePath: string): string {
  if (filePath === "~") {
    return NodeOS.homedir();
  }
  if (filePath.startsWith("~/")) {
    return NodePath.join(NodeOS.homedir(), filePath.slice(2));
  }
  return filePath;
}

function resolveScreenshotSearchDirs(): ReadonlyArray<string> {
  const override = process.env.CUE_SCREENSHOT_DIR?.trim();
  if (override) {
    return [expandLeadingTilde(override)];
  }
  const dirs: Array<string> = [];
  try {
    const raw = NodeChildProcess.execFileSync(
      "defaults",
      ["read", "com.apple.screencapture", "location"],
      {
        encoding: "utf8",
        timeout: 1500,
        stdio: ["ignore", "pipe", "ignore"],
      },
    ).trim();
    if (raw.length > 0) {
      dirs.push(NodePath.resolve(expandLeadingTilde(raw)));
    }
  } catch {
    // Non-macOS or unset screencapture location falls back to standard directories.
  }
  dirs.push(
    NodePath.join(NodeOS.homedir(), "Desktop"),
    NodePath.join(NodeOS.homedir(), "Pictures", "Screenshots"),
  );
  return [...new Set(dirs)];
}

type ScreenshotCandidate = {
  readonly fullPath: string;
  readonly name: string;
  readonly mimeType: string;
  readonly mtimeMs: number;
  readonly size: number;
  readonly isScreenshotName: boolean;
};

function readLatestScreenshotSync(): LatestScreenshotResult {
  const candidates: Array<ScreenshotCandidate> = [];
  for (const dir of resolveScreenshotSearchDirs()) {
    let entries: ReadonlyArray<NodeFS.Dirent>;
    try {
      entries = NodeFS.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) continue;
      const ext = NodePath.extname(entry.name).toLowerCase();
      const mimeType = IMAGE_MIME_BY_EXT[ext];
      if (!mimeType) continue;
      const fullPath = NodePath.join(dir, entry.name);
      try {
        const stat = NodeFS.statSync(fullPath);
        if (!stat.isFile()) continue;
        candidates.push({
          fullPath,
          name: entry.name,
          mimeType,
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          isScreenshotName: SCREENSHOT_NAME_PATTERN.test(entry.name),
        });
      } catch {
        continue;
      }
    }
  }

  if (candidates.length === 0) {
    throw new Error("No recent screenshot found on Desktop.");
  }

  const now = Date.now();
  const recentScreenshots = candidates.filter(
    (candidate) =>
      candidate.isScreenshotName && now - candidate.mtimeMs <= SCREENSHOT_RECENT_WINDOW_MS,
  );
  const pool = recentScreenshots.length > 0 ? recentScreenshots : candidates;
  const selected = pool.toSorted((a, b) => b.mtimeMs - a.mtimeMs)[0];
  if (!selected) {
    throw new Error("No recent screenshot found on Desktop.");
  }
  if (selected.size > SCREENSHOT_MAX_BYTES) {
    throw new Error("Latest screenshot exceeds the 10 MiB size limit.");
  }

  const buf = NodeFS.readFileSync(selected.fullPath);
  if (buf.byteLength > SCREENSHOT_MAX_BYTES) {
    throw new Error("Latest screenshot exceeds the 10 MiB size limit.");
  }

  return {
    name: TrimmedNonEmptyString.make(selected.name),
    mimeType: TrimmedNonEmptyString.make(selected.mimeType),
    sizeBytes: buf.byteLength,
    dataUrl: `data:${selected.mimeType};base64,${buf.toString("base64")}`,
  };
}

const MAC_CORE_GRAPHICS_PATH = "/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics";

// Lightweight macOS hardware-flag watcher (no Accessibility permission needed) that detects
// the global hold-to-dictate shortcut (default: Globe / Fn key, keyCode 63) system-wide.
const MAC_GLOBAL_DICTATION_WATCHER_SCRIPT = `
import ctypes, json, os, plistlib, subprocess, sys, time

cg = ctypes.CDLL("${MAC_CORE_GRAPHICS_PATH}")
cg.CGEventSourceFlagsState.argtypes = [ctypes.c_uint32]
cg.CGEventSourceFlagsState.restype = ctypes.c_uint64
cg.CGEventSourceKeyState.argtypes = [ctypes.c_uint32, ctypes.c_uint16]
cg.CGEventSourceKeyState.restype = ctypes.c_bool

NAV_KEYS = (115, 116, 117, 119, 121, 123, 124, 125, 126)
MOD_MASK = 0x100000 | 0x040000 | 0x080000 | 0x020000

def read_dictation_shortcut():
    bundle_id = os.environ.get("CUE_DICTATION_SHORTCUT_BUNDLE_ID", "").strip()
    if bundle_id:
        try:
            raw = subprocess.check_output(
                ["defaults", "export", bundle_id, "-"],
                stderr=subprocess.DEVNULL,
                timeout=1.0,
            )
            plist = plistlib.loads(raw)
            data = plist.get("dictationShortcut")
            if isinstance(data, (bytes, bytearray)):
                parsed = json.loads(data.decode("utf-8"))
                key = int(parsed.get("key", 63))
                mods = int(parsed.get("modifiers", 0))
                return (key, mods)
        except Exception:
            pass
    return (63, 0)

def check_shortcut(key, mods):
    flags = int(cg.CGEventSourceFlagsState(0))
    if key == 63 and mods == 0:
        if cg.CGEventSourceKeyState(0, 63):
            return True
        if (flags & 0x800000) and not (flags & MOD_MASK):
            for nav in NAV_KEYS:
                if cg.CGEventSourceKeyState(0, nav):
                    return False
            return True
        return False
    if not cg.CGEventSourceKeyState(0, key):
        return False
    # LauncherModifiers bitmask: 1=cmd, 2=shift, 4=option, 8=control
    if (mods & 1) and not (flags & 0x100000):
        return False
    if (mods & 2) and not (flags & 0x020000):
        return False
    if (mods & 4) and not (flags & 0x080000):
        return False
    if (mods & 8) and not (flags & 0x040000):
        return False
    return True

shortcut = read_dictation_shortcut()
last_refresh = time.monotonic()
last_state = None
while True:
    now = time.monotonic()
    if now - last_refresh >= 10.0:
        shortcut = read_dictation_shortcut()
        last_refresh = now
    active = check_shortcut(shortcut[0], shortcut[1])
    if active != last_state:
        last_state = active
        try:
            sys.stdout.write("1\\n" if active else "0\\n")
            sys.stdout.flush()
        except BrokenPipeError:
            break
    time.sleep(0.04)
`.trim();

const globalDictationListeners = new Set<(active: boolean) => void>();
let globalDictationChild: NodeChildProcess.ChildProcess | null = null;
let globalDictationLastActive = false;

function stopGlobalDictationWatcher(): void {
  const child = globalDictationChild;
  globalDictationChild = null;
  globalDictationLastActive = false;
  if (child && !child.killed) {
    try {
      child.kill("SIGTERM");
    } catch {
      // Ignore already exited watcher.
    }
  }
}

function ensureGlobalDictationWatcher(): void {
  if (globalDictationChild !== null) return;
  if (!NodeFS.existsSync(MAC_CORE_GRAPHICS_PATH)) return;
  try {
    const child = NodeChildProcess.spawn(
      "python3",
      ["-u", "-c", MAC_GLOBAL_DICTATION_WATCHER_SCRIPT],
      {
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    globalDictationChild = child;
    let buffer = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex >= 0) {
        const line = buffer.slice(0, newlineIndex).trim();
        buffer = buffer.slice(newlineIndex + 1);
        if (line === "1" || line === "0") {
          const nextActive = line === "1";
          if (nextActive !== globalDictationLastActive) {
            globalDictationLastActive = nextActive;
            for (const listener of globalDictationListeners) {
              listener(nextActive);
            }
          }
        }
        newlineIndex = buffer.indexOf("\n");
      }
    });
    const handleExit = () => {
      if (globalDictationChild === child) {
        globalDictationChild = null;
        if (globalDictationLastActive) {
          globalDictationLastActive = false;
          for (const listener of globalDictationListeners) {
            listener(false);
          }
        }
      }
    };
    child.on("error", handleExit);
    child.on("exit", handleExit);
  } catch {
    globalDictationChild = null;
  }
}

function subscribeMacGlobalDictation(listener: (active: boolean) => void): () => void {
  globalDictationListeners.add(listener);
  ensureGlobalDictationWatcher();
  listener(globalDictationLastActive);
  return () => {
    globalDictationListeners.delete(listener);
    if (globalDictationListeners.size === 0) {
      stopGlobalDictationWatcher();
    }
  };
}

export class VoiceTtsService extends Context.Service<
  VoiceTtsService,
  {
    readonly synthesize: (
      input: VoiceSynthesizeInput,
    ) => Effect.Effect<VoiceSynthesizeResult, TaskError>;
    readonly getConfig: () => Effect.Effect<VoiceConfigResult, TaskError>;
    readonly saveConfig: (
      input: VoiceConfigSaveInput,
    ) => Effect.Effect<VoiceConfigResult, TaskError>;
    readonly startLiveSession: (
      input: VoiceLiveSessionInput,
    ) => Effect.Effect<VoiceLiveSessionResult, TaskError>;
    readonly getLatestScreenshot: () => Effect.Effect<LatestScreenshotResult, TaskError>;
    readonly globalDictationStream: Stream.Stream<GlobalDictationState, TaskError>;
  }
>()("@t3tools/tasks-server/voice/VoiceTtsService") {}

export const VoiceTtsServiceLive = Layer.succeed(VoiceTtsService, {
  getConfig: Effect.fn("VoiceTtsService.getConfig")(function* () {
    return yield* Effect.tryPromise({
      try: async () => buildVoiceConfigResult(readStoredConfig()),
      catch: (error) =>
        new TaskError({
          message:
            error instanceof Error ? error.message : "Could not load voice TTS configuration.",
        }),
    });
  }),

  saveConfig: Effect.fn("VoiceTtsService.saveConfig")(function* (input: VoiceConfigSaveInput) {
    return yield* Effect.tryPromise({
      try: async () => {
        const current = readStoredConfig();
        const nextProvider = input.provider ?? current.provider;
        const providerChanged = nextProvider !== current.provider;

        let nextVoiceId: string;
        if (input.voiceId !== undefined) {
          const trimmed = input.voiceId?.trim() ?? "";
          nextVoiceId = trimmed.length > 0 ? trimmed : DEFAULT_VOICE_BY_PROVIDER[nextProvider];
        } else if (providerChanged) {
          nextVoiceId = DEFAULT_VOICE_BY_PROVIDER[nextProvider];
        } else {
          nextVoiceId = current.voiceId;
        }

        let nextModelId: string;
        if (input.modelId !== undefined) {
          const trimmed = input.modelId?.trim() ?? "";
          nextModelId = trimmed.length > 0 ? trimmed : DEFAULT_MODEL_BY_PROVIDER[nextProvider];
        } else if (providerChanged) {
          nextModelId = DEFAULT_MODEL_BY_PROVIDER[nextProvider];
        } else {
          nextModelId = current.modelId;
        }

        const nextApiKeys: Partial<Record<VoiceTtsProvider, string>> = { ...current.apiKeys };
        if (input.clearApiKey === true) {
          delete nextApiKeys[nextProvider];
        } else if (typeof input.apiKey === "string") {
          const trimmed = input.apiKey.trim();
          if (trimmed.length > 0) {
            nextApiKeys[nextProvider] = trimmed;
          }
        }

        const elevenLabsKeyUpdated =
          nextProvider === "elevenlabs" &&
          (input.clearApiKey === true ||
            (typeof input.apiKey === "string" && input.apiKey.trim().length > 0));
        const nextLiveAgentId = elevenLabsKeyUpdated ? undefined : current.liveAgentId;
        const nextLiveAgentVersion = nextLiveAgentId ? current.liveAgentVersion : undefined;

        const nextConfig: StoredVoiceConfig = {
          provider: nextProvider,
          voiceId: nextVoiceId,
          modelId: nextModelId,
          apiKeys: nextApiKeys,
          ...(nextLiveAgentId ? { liveAgentId: nextLiveAgentId } : {}),
          ...(nextLiveAgentVersion !== undefined ? { liveAgentVersion: nextLiveAgentVersion } : {}),
        };
        writeStoredConfig(nextConfig);

        if (elevenLabsKeyUpdated) {
          elevenLabsVoicesCache.clear();
          elevenLabsConvAiCache.clear();
        }

        return buildVoiceConfigResult(nextConfig);
      },
      catch: (error) =>
        new TaskError({
          message:
            error instanceof Error ? error.message : "Could not save voice TTS configuration.",
        }),
    });
  }),

  synthesize: Effect.fn("VoiceTtsService.synthesize")(function* (input: VoiceSynthesizeInput) {
    const text = input.text.trim();
    const config = readStoredConfig();
    const selectedResolution = resolveApiKey(config, config.provider);

    if (selectedResolution.apiKey) {
      const voiceId =
        input.voice?.trim() || config.voiceId || DEFAULT_VOICE_BY_PROVIDER[config.provider];
      const modelId = config.modelId || DEFAULT_MODEL_BY_PROVIDER[config.provider];
      return yield* Effect.tryPromise({
        try: () =>
          synthesizeWithProvider(
            config.provider,
            text,
            selectedResolution.apiKey!,
            voiceId,
            modelId,
          ),
        catch: (error) =>
          new TaskError({
            message:
              error instanceof Error ? error.message : "Could not synthesize neural voice audio.",
          }),
      });
    }

    for (const fallbackProvider of VOICE_PROVIDERS) {
      if (fallbackProvider === config.provider) continue;
      const fallbackResolution = resolveApiKey(config, fallbackProvider);
      if (!fallbackResolution.apiKey) continue;
      const voiceId = input.voice?.trim() || DEFAULT_VOICE_BY_PROVIDER[fallbackProvider];
      const modelId = DEFAULT_MODEL_BY_PROVIDER[fallbackProvider];
      return yield* Effect.tryPromise({
        try: () =>
          synthesizeWithProvider(
            fallbackProvider,
            text,
            fallbackResolution.apiKey!,
            voiceId,
            modelId,
          ),
        catch: (error) =>
          new TaskError({
            message:
              error instanceof Error ? error.message : "Could not synthesize neural voice audio.",
          }),
      });
    }

    return yield* new TaskError({
      message: `Add your ${PROVIDER_DISPLAY_NAME[config.provider]} API key in Settings -> Voice to enable voice briefings.`,
    });
  }),

  startLiveSession: Effect.fn("VoiceTtsService.startLiveSession")(function* (
    input: VoiceLiveSessionInput,
  ) {
    const stored = readStoredConfig();
    const { apiKey } = resolveApiKey(stored, "elevenlabs");
    if (stored.provider !== "elevenlabs" || !apiKey) {
      return yield* new TaskError({ message: LIVE_UNSUPPORTED_MESSAGE });
    }

    const voiceId = input.voiceId?.trim() || stored.voiceId || DEFAULT_ELEVENLABS_VOICE;

    return yield* Effect.tryPromise({
      try: async () => {
        const reusedExistingAgent = Boolean(stored.liveAgentId);
        let agentId = await ensureCueLiveAgent(stored, apiKey, voiceId);
        let signedUrlResult = await fetchElevenLabsSignedUrl(apiKey, agentId);

        if (signedUrlResult.kind === "not_found" && reusedExistingAgent) {
          const latest = readStoredConfig();
          const cleared: StoredVoiceConfig = {
            provider: latest.provider,
            voiceId: latest.voiceId,
            modelId: latest.modelId,
            apiKeys: latest.apiKeys,
          };
          writeStoredConfig(cleared);
          agentId = await createAndPersistCueLiveAgent(apiKey, voiceId);
          signedUrlResult = await fetchElevenLabsSignedUrl(apiKey, agentId);
        }

        if (signedUrlResult.kind !== "ok") {
          throw new Error(signedUrlResult.errorMessage);
        }

        elevenLabsConvAiCache.set(hashApiKey(apiKey), {
          expiresAt: Date.now() + ELEVENLABS_CONVAI_CACHE_TTL_MS,
          status: "ready",
        });

        return {
          signedUrl: TrimmedNonEmptyString.make(signedUrlResult.signedUrl),
          agentId: TrimmedNonEmptyString.make(agentId),
          voiceId: TrimmedNonEmptyString.make(voiceId),
        };
      },
      catch: (error) =>
        new TaskError({
          message:
            error instanceof Error ? error.message : "Could not start ElevenLabs live session.",
        }),
    });
  }),

  getLatestScreenshot: Effect.fn("VoiceTtsService.getLatestScreenshot")(function* () {
    return yield* Effect.try({
      try: () => readLatestScreenshotSync(),
      catch: (error) =>
        new TaskError({
          message:
            error instanceof Error ? error.message : "No recent screenshot found on Desktop.",
        }),
    });
  }),

  globalDictationStream: Stream.callback<GlobalDictationState>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() =>
        subscribeMacGlobalDictation((active) => {
          Queue.offerUnsafe(queue, { active });
        }),
      ),
      (unsubscribe) => Effect.sync(unsubscribe),
    ),
  ),
});
