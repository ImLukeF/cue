import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { TrimmedNonEmptyString, type EnvironmentId } from "@t3tools/contracts";
import {
  BOTS_RPC_METHODS,
  BotsRpcGroup,
  type VoiceConfigResult,
  type VoiceConfigSaveInput,
  type VoiceSynthesizeResult,
  type VoiceTtsProvider,
} from "@t3tools/tasks-contracts/v1";
import { RefreshCwIcon, SquareIcon, Trash2Icon, Volume2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { T, useGT } from "gt-react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { m } from "~/i18n/messages";
import { requestExperimentalFeatureRpc } from "../../product/FeatureRpc";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Skeleton } from "../ui/skeleton";
import { toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useOptionalSettingsScope } from "./SettingsScopeContext";

const TEST_BRIEFING_TEXT = "Voice briefings are live. Good to merge or deploy?";

const VOICE_PROVIDERS: ReadonlyArray<VoiceTtsProvider> = ["elevenlabs", "fish", "openai", "gemini"];

function getVoiceConfigRpc(environmentId: EnvironmentId): Promise<VoiceConfigResult> {
  return requestExperimentalFeatureRpc(
    environmentId,
    BotsRpcGroup,
    (client) => client[BOTS_RPC_METHODS.getVoiceConfig]({}),
    { method: BOTS_RPC_METHODS.getVoiceConfig, input: {} },
  );
}

function saveVoiceConfigRpc(
  environmentId: EnvironmentId,
  input: VoiceConfigSaveInput,
): Promise<VoiceConfigResult> {
  return requestExperimentalFeatureRpc(
    environmentId,
    BotsRpcGroup,
    (client) => client[BOTS_RPC_METHODS.saveVoiceConfig](input),
    { method: BOTS_RPC_METHODS.saveVoiceConfig, input },
  );
}

function synthesizeVoiceRpc(
  environmentId: EnvironmentId,
  text: string,
  voice?: string | null,
): Promise<VoiceSynthesizeResult> {
  const trimmedVoice = voice?.trim();
  const input = {
    text: TrimmedNonEmptyString.make(text),
    ...(trimmedVoice && trimmedVoice.length <= 64 ? { voice: trimmedVoice } : {}),
  };
  return requestExperimentalFeatureRpc(
    environmentId,
    BotsRpcGroup,
    (client) => client[BOTS_RPC_METHODS.synthesizeVoice](input),
    { method: BOTS_RPC_METHODS.synthesizeVoice, input },
  );
}

function extractErrorMessage(error: unknown, fallback: string): string {
  const known = thrownErrorMessage(error, m);
  if (known) return known;
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  if (typeof error === "string" && error.trim().length > 0) return error;
  return fallback;
}

function base64ToAudioBlob(base64: string, mimeType: string): Blob {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function providerDisplayName(provider: VoiceTtsProvider, gt: ReturnType<typeof useGT>): string {
  switch (provider) {
    case "elevenlabs":
      return gt("ElevenLabs (Recommended)");
    case "fish":
      return gt("Fish Audio (JARVIS)");
    case "openai":
      return gt("OpenAI");
    case "gemini":
      return gt("Gemini");
  }
}

function apiKeyPlaceholder(
  provider: VoiceTtsProvider,
  hasSavedKey: boolean,
  gt: ReturnType<typeof useGT>,
): string {
  if (hasSavedKey) {
    return gt("Paste a new key to replace saved key");
  }
  switch (provider) {
    case "elevenlabs":
      return gt("Paste your ElevenLabs API key (sk_...)");
    case "fish":
      return gt("Paste your Fish Audio API key");
    case "openai":
      return gt("Paste your OpenAI API key (sk-...)");
    case "gemini":
      return gt("Paste your Gemini API key (AIza...)");
  }
}

function VoiceBriefingSettingsContent({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();

  const [config, setConfig] = useState<VoiceConfigResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [refreshingVoices, setRefreshingVoices] = useState(false);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [customVoiceIdDraft, setCustomVoiceIdDraft] = useState("");
  const [testingState, setTestingState] = useState<"idle" | "synthesizing" | "playing">("idle");
  const [testError, setTestError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const playGenerationRef = useRef(0);

  const disposeTestAudio = useStableCallback(() => {
    playGenerationRef.current += 1;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = "";
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
  });

  const stopTestAudio = useStableCallback(() => {
    disposeTestAudio();
    setTestingState("idle");
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- disposes imperative HTMLAudioElement and revokes its object URL on unmount
  useEffect(() => {
    return () => {
      disposeTestAudio();
    };
  }, [disposeTestAudio]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches initial voice briefing configuration from the connected server
  useEffect(() => {
    let cancelled = false;
    void getVoiceConfigRpc(environmentId)
      .then((next) => {
        if (cancelled) return;
        setConfig(next);
        setLoadError(null);
        setLoading(false);
      })
      .catch((error) => {
        if (cancelled) return;
        setLoadError(extractErrorMessage(error, gt("Could not load voice briefing settings.")));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [environmentId, gt]);

  const reloadConfig = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const next = await getVoiceConfigRpc(environmentId);
      setConfig(next);
    } catch (error) {
      setLoadError(extractErrorMessage(error, gt("Could not load voice briefing settings.")));
    } finally {
      setLoading(false);
    }
  };

  if (loading && config === null) {
    return (
      <div className="space-y-3 px-3 py-3 sm:px-4">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    );
  }

  if (loadError && config === null) {
    return (
      <SettingsRow
        title={gt("Voice briefings unavailable")}
        description={loadError}
        control={
          <Button type="button" variant="outline" size="sm" onClick={() => void reloadConfig()}>
            <T>Retry</T>
          </Button>
        }
      />
    );
  }

  const activeProvider: VoiceTtsProvider = config?.provider ?? "elevenlabs";
  const voices = config?.voices ?? [];
  const selectedVoiceId = config?.voiceId ?? "";
  const matchedVoice = voices.find((voice) => voice.id === selectedVoiceId) ?? null;
  const hasCustomVoiceId = selectedVoiceId !== "" && matchedVoice === null;

  const handleProviderChange = async (nextProvider: VoiceTtsProvider) => {
    if (saving || nextProvider === activeProvider) return;
    stopTestAudio();
    setSaving(true);
    setTestError(null);
    try {
      const updated = await saveVoiceConfigRpc(environmentId, { provider: nextProvider });
      setConfig(updated);
      setApiKeyDraft("");
      setCustomVoiceIdDraft("");
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not switch voice provider"),
        description: extractErrorMessage(error, gt("Please try again.")),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveApiKey = async () => {
    const trimmed = apiKeyDraft.trim();
    if (saving || !trimmed) return;
    stopTestAudio();
    setSaving(true);
    setTestError(null);
    try {
      const saved = await saveVoiceConfigRpc(environmentId, {
        provider: activeProvider,
        apiKey: trimmed,
      });
      setConfig(saved);
      setApiKeyDraft("");
      // Reload config after saving a key so subscription voices populate immediately.
      try {
        const refreshed = await getVoiceConfigRpc(environmentId);
        setConfig(refreshed);
      } catch {
        // Keep the saved config if the follow-up voice list refresh fails.
      }
      toastManager.add({
        type: "success",
        title: gt("API key saved"),
        description: gt("Your voice list has been updated."),
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not save API key"),
        description: extractErrorMessage(error, gt("Check the key and try again.")),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveApiKey = async () => {
    if (saving) return;
    stopTestAudio();
    setSaving(true);
    setTestError(null);
    try {
      const updated = await saveVoiceConfigRpc(environmentId, {
        provider: activeProvider,
        clearApiKey: true,
      });
      setConfig(updated);
      setApiKeyDraft("");
      toastManager.add({
        type: "success",
        title: gt("API key removed"),
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not remove API key"),
        description: extractErrorMessage(error, gt("Please try again.")),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleVoiceSelect = async (nextVoiceId: string) => {
    if (saving || !nextVoiceId) return;
    stopTestAudio();
    setSaving(true);
    setTestError(null);
    try {
      const updated = await saveVoiceConfigRpc(environmentId, {
        provider: activeProvider,
        voiceId: nextVoiceId,
      });
      setConfig(updated);
      setCustomVoiceIdDraft("");
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not update voice"),
        description: extractErrorMessage(error, gt("Please try again.")),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCustomVoiceId = async () => {
    const trimmed = customVoiceIdDraft.trim();
    if (saving || !trimmed) return;
    stopTestAudio();
    setSaving(true);
    setTestError(null);
    try {
      const updated = await saveVoiceConfigRpc(environmentId, {
        provider: activeProvider,
        voiceId: trimmed,
      });
      setConfig(updated);
      setCustomVoiceIdDraft("");
      toastManager.add({
        type: "success",
        title: gt("Custom voice ID saved"),
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not save custom voice ID"),
        description: extractErrorMessage(error, gt("Please try again.")),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRefreshVoices = async () => {
    if (refreshingVoices) return;
    setRefreshingVoices(true);
    try {
      const refreshed = await getVoiceConfigRpc(environmentId);
      setConfig(refreshed);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt("Could not refresh voices"),
        description: extractErrorMessage(error, gt("Please try again.")),
      });
    } finally {
      setRefreshingVoices(false);
    }
  };

  const handleTestVoice = async () => {
    if (testingState !== "idle") {
      stopTestAudio();
      return;
    }

    stopTestAudio();
    const generation = playGenerationRef.current;
    setTestingState("synthesizing");
    setTestError(null);

    try {
      const result = await synthesizeVoiceRpc(
        environmentId,
        TEST_BRIEFING_TEXT,
        selectedVoiceId || null,
      );
      if (generation !== playGenerationRef.current) return;

      const blob = base64ToAudioBlob(result.audioBase64, result.mimeType);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioRef.current = audio;
      audioUrlRef.current = url;
      setTestingState("playing");

      await new Promise<void>((resolve, reject) => {
        audio.onended = () => {
          if (audioRef.current === audio) audioRef.current = null;
          if (audioUrlRef.current === url) {
            URL.revokeObjectURL(url);
            audioUrlRef.current = null;
          }
          if (generation === playGenerationRef.current) {
            setTestingState("idle");
          }
          resolve();
        };
        audio.onerror = () => {
          reject(new Error(audio.error?.message || gt("Audio playback failed.")));
        };
        void audio.play().catch(reject);
      });
    } catch (error) {
      if (generation !== playGenerationRef.current) return;
      stopTestAudio();
      const message = extractErrorMessage(
        error,
        gt("Could not synthesize speech. Check your API key and voice selection."),
      );
      setTestError(message);
      toastManager.add({
        type: "error",
        title: gt("Voice test failed"),
        description: message,
      });
    }
  };

  const statusBadge =
    config?.apiKeySource === "saved" ? (
      <Badge variant="success" size="sm">
        <T>Connected</T>
      </Badge>
    ) : config?.apiKeySource === "env" ? (
      <Badge variant="info" size="sm">
        <T>From env</T>
      </Badge>
    ) : (
      <Badge variant="secondary" size="sm">
        <T>Not set</T>
      </Badge>
    );

  return (
    <>
      <SettingsRow
        title={gt("Provider")}
        description={gt("Choose which text-to-speech service speaks your briefings.")}
        control={
          <Select
            value={activeProvider}
            disabled={saving}
            onValueChange={(value) => {
              if (
                value === "elevenlabs" ||
                value === "fish" ||
                value === "openai" ||
                value === "gemini"
              ) {
                void handleProviderChange(value);
              }
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label={gt("Voice briefing provider")}
              className="min-w-0 @min-[32rem]/settings-row:w-56"
            >
              <SelectValue>{providerDisplayName(activeProvider, gt)}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {VOICE_PROVIDERS.map((provider) => (
                <SelectItem key={provider} value={provider}>
                  {providerDisplayName(provider, gt)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />

      <SettingsRow
        title={
          <span className="inline-flex items-center gap-2">
            <span>
              <T>API key</T>
            </span>
            {statusBadge}
          </span>
        }
        description={
          activeProvider === "elevenlabs" ? (
            <T>
              Get your key at{" "}
              <a
                href="https://elevenlabs.io/app/settings/api-keys"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 hover:text-foreground"
              >
                elevenlabs.io
              </a>{" "}
              → Profile → API Keys. Enable Text to Speech, Voices: Read, and Agents Platform: Read
              &amp; Write (Flash v2.5 uses 0.5 credits/char).
            </T>
          ) : activeProvider === "fish" ? (
            <T>
              Get your key at{" "}
              <a
                href="https://fish.audio/app/api-keys/"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 hover:text-foreground"
              >
                fish.audio
              </a>{" "}
              → API Keys. Speaks briefings in the JARVIS voice. Live voice chat needs ElevenLabs.
            </T>
          ) : activeProvider === "openai" ? (
            <T>
              Get your key at{" "}
              <a
                href="https://platform.openai.com/api-keys"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 hover:text-foreground"
              >
                platform.openai.com
              </a>{" "}
              → API keys (uses gpt-4o-mini-tts).
            </T>
          ) : (
            <T>
              Get your key at{" "}
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 hover:text-foreground"
              >
                aistudio.google.com
              </a>{" "}
              → Get API key (uses Gemini 2.5 Flash TTS).
            </T>
          )
        }
      >
        <div className="mt-2.5 flex flex-wrap items-center gap-2 pb-2">
          <Input
            type="password"
            size="sm"
            autoComplete="off"
            spellCheck={false}
            value={apiKeyDraft}
            disabled={saving}
            aria-label={gt("API key")}
            placeholder={apiKeyPlaceholder(activeProvider, config?.apiKeySource === "saved", gt)}
            className="min-w-0 flex-1 sm:max-w-md"
            onChange={(event) => setApiKeyDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && apiKeyDraft.trim()) {
                event.preventDefault();
                void handleSaveApiKey();
              }
            }}
          />
          <Button
            type="button"
            size="sm"
            disabled={saving || apiKeyDraft.trim().length === 0}
            onClick={() => void handleSaveApiKey()}
          >
            <T>Save key</T>
          </Button>
          {config?.apiKeySource === "saved" ? (
            <Button
              type="button"
              size="sm"
              variant="destructive-outline"
              disabled={saving}
              onClick={() => void handleRemoveApiKey()}
            >
              <Trash2Icon className="size-3.5" />
              <T>Remove</T>
            </Button>
          ) : null}
        </div>
        {activeProvider === "elevenlabs" && config?.liveStatus === "ready" ? (
          <div className="flex flex-wrap items-center gap-2 pb-2 text-xs text-muted-foreground">
            <Badge variant="success" size="sm">
              <T>Live two-way ready</T>
            </Badge>
            <span>
              <T>
                Briefings cut in live with barge-in, execute actions, and hang up automatically.
              </T>
            </span>
          </div>
        ) : activeProvider === "elevenlabs" && config?.liveStatus === "needs_permission" ? (
          <div className="flex flex-wrap items-center gap-2 pb-2 text-xs text-warning-foreground">
            <Badge variant="warning" size="sm">
              <T>One-way TTS only</T>
            </Badge>
            <span>
              <T>
                Want live two-way voice? Enable Agents Platform (Read &amp; Write) on your
                ElevenLabs API key and save it again.
              </T>
            </span>
          </div>
        ) : null}
      </SettingsRow>

      <SettingsRow
        title={gt("Voice")}
        description={
          activeProvider === "elevenlabs"
            ? gt("Pick any voice from your ElevenLabs subscription, or paste a custom voice ID.")
            : gt("Choose the voice used for spoken briefings.")
        }
        control={
          <div className="flex w-full min-w-0 items-center gap-1.5 @min-[32rem]/settings-row:w-auto">
            <Select
              value={matchedVoice?.id ?? ""}
              disabled={saving || voices.length === 0}
              onValueChange={(value) => {
                if (value) void handleVoiceSelect(value);
              }}
            >
              <SelectTrigger
                size="sm"
                aria-label={gt("Briefing voice")}
                className="min-w-0 flex-1 @min-[32rem]/settings-row:w-60 @min-[32rem]/settings-row:flex-initial"
              >
                <SelectValue>
                  {matchedVoice
                    ? matchedVoice.name
                    : hasCustomVoiceId
                      ? gt("Custom ({voiceId})", { voiceId: selectedVoiceId })
                      : voices.length === 0
                        ? gt("No voices available")
                        : gt("Select a voice")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {voices.map((voice) => (
                  <SelectItem key={voice.id} value={voice.id}>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{voice.name}</span>
                      {voice.label && voice.label !== voice.name ? (
                        <span className="truncate text-xs text-muted-foreground">
                          {voice.label}
                        </span>
                      ) : null}
                    </span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <SharedTooltipTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  aria-label={gt("Refresh voices")}
                  disabled={refreshingVoices || saving}
                  onClick={() => void handleRefreshVoices()}
                >
                  <RefreshCwIcon />
                </Button>
              }
              label={<T>Refresh voices</T>}
            />
          </div>
        }
      >
        {activeProvider === "elevenlabs" ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-2 pb-2">
            <Input
              type="text"
              size="sm"
              font="mono"
              spellCheck={false}
              value={customVoiceIdDraft}
              disabled={saving}
              aria-label={gt("Custom ElevenLabs voice ID")}
              placeholder={
                hasCustomVoiceId
                  ? gt("Current custom ID: {voiceId}", { voiceId: selectedVoiceId })
                  : gt("Optional: paste a custom ElevenLabs voice ID")
              }
              className="min-w-0 flex-1 sm:max-w-sm"
              onChange={(event) => setCustomVoiceIdDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && customVoiceIdDraft.trim()) {
                  event.preventDefault();
                  void handleSaveCustomVoiceId();
                }
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving || customVoiceIdDraft.trim().length === 0}
              onClick={() => void handleSaveCustomVoiceId()}
            >
              <T>Use voice ID</T>
            </Button>
          </div>
        ) : null}
      </SettingsRow>

      <SettingsRow
        title={gt("Test voice")}
        description={
          testError ? (
            <span className="text-destructive">{testError}</span>
          ) : (
            gt("Hear a sample briefing right away with your current provider and voice.")
          )
        }
        control={
          <Button
            type="button"
            size="sm"
            variant={testingState === "playing" ? "outline" : "default"}
            disabled={saving || testingState === "synthesizing"}
            onClick={() => void handleTestVoice()}
          >
            {testingState === "playing" ? (
              <>
                <SquareIcon className="size-3.5" />
                <T>Stop</T>
              </>
            ) : testingState === "synthesizing" ? (
              <>
                <Volume2Icon className="size-3.5" />
                <T>Testing...</T>
              </>
            ) : (
              <>
                <Volume2Icon className="size-3.5" />
                <T>Test voice</T>
              </>
            )}
          </Button>
        }
      />
    </>
  );
}

export function VoiceBriefingSettingsSection() {
  const gt = useGT();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const settingsScope = useOptionalSettingsScope();
  // Always configure voice briefings on this machine's primary environment first so remote linked servers don't hijack local TTS settings.
  const environmentId =
    primaryEnvironmentId ?? settingsScope?.connectedEnvironments[0]?.environmentId ?? null;

  return (
    <SettingsSection id="voice-briefings" title={gt("Voice briefings")}>
      <div className="px-3 py-2.5 text-xs leading-relaxed text-muted-foreground sm:px-4">
        <T>
          Speak thread completions and action confirmations using your ElevenLabs, OpenAI, or Gemini
          API key.
        </T>
      </div>

      {environmentId ? (
        <VoiceBriefingSettingsContent key={environmentId} environmentId={environmentId} />
      ) : (
        <SettingsRow
          title={gt("Voice provider")}
          description={gt("Connect an environment to configure voice briefings.")}
        />
      )}
    </SettingsSection>
  );
}
