import type { InstructionFileEntry } from "@t3tools/tasks-contracts/v1";
import { msg } from "gt-react";

export interface FrontmatterSplit {
  /** Exact leading YAML frontmatter block including both `---` delimiters and trailing newline, or null. */
  readonly frontmatter: string | null;
  /** Markdown body after frontmatter. */
  readonly body: string;
}

const FRONTMATTER_RE = /^---[ \t]*\r?\n([\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/;

/**
 * Separates a leading YAML frontmatter block (`---\n...\n---`) so rich Markdown
 * editing cannot rewrite frontmatter keys or delimiters.
 */
export function splitFrontmatter(markdown: string): FrontmatterSplit {
  const match = FRONTMATTER_RE.exec(markdown);
  if (!match) return { frontmatter: null, body: markdown };
  const rawBlock = match[0];
  return {
    frontmatter: rawBlock,
    body: markdown.slice(rawBlock.length),
  };
}

/** Recombines preserved YAML frontmatter with an edited Markdown body. */
export function joinFrontmatter(frontmatter: string | null, body: string): string {
  if (frontmatter === null) return body;
  if (frontmatter.endsWith("\n") || body.length === 0) return frontmatter + body;
  return `${frontmatter}\n${body}`;
}

/** Extracts the inner YAML lines (without `---` fences) for editing or display. */
export function frontmatterInner(frontmatter: string): string {
  const normalized = frontmatter.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  // Drop opening `---` and closing `---` (plus trailing empty split after newline).
  const endIndex = lines.findLastIndex((line) => line.trim() === "---");
  if (endIndex <= 0) return "";
  return lines.slice(1, endIndex).join("\n");
}

/** Wraps edited YAML lines back into a fenced frontmatter block, or null if cleared. */
export function wrapFrontmatter(inner: string): string | null {
  const trimmed = inner.trim();
  if (trimmed.length === 0) return null;
  return `---\n${inner.replace(/\r\n/g, "\n").replace(/\n+$/, "")}\n---\n`;
}

export function formatByteSize(bytes: number | null): string {
  if (bytes === null) return "";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 10) return `${kb.toFixed(1)} KB`;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function agentLabel(agent: InstructionFileEntry["agent"]): string {
  switch (agent) {
    case "claude":
      return "Claude";
    case "codex":
      return "Codex";
    case "agents":
      return "Agents";
    case "gemini":
      return "Gemini";
    case "cursor":
      return "Cursor";
    case "copilot":
      return "Copilot";
    case "windsurf":
      return "Windsurf";
    case "cline":
      return "Cline";
    case "opencode":
      return "OpenCode";
  }
}

export function instructionSlotDescription(entry: InstructionFileEntry): string {
  if (entry.id === "global:claude") {
    return msg("Loaded by Claude Code across every project on this machine.");
  }
  if (entry.id === "global:codex") {
    return msg("Loaded by Codex across every project on this machine.");
  }
  if (entry.id === "global:agents") {
    return msg("Shared universal agent rules across projects on this machine.");
  }
  if (entry.id === "global:gemini") {
    return msg("Loaded by Gemini agents across every project on this machine.");
  }
  if (entry.id === "global:opencode") {
    return msg("Loaded by OpenCode across every project on this machine.");
  }
  if (entry.id === "project:CLAUDE.md") {
    return msg("Loaded by Claude Code whenever an agent works in this project.");
  }
  if (entry.id === "project:AGENTS.md") {
    return msg(
      "Shared repository instructions read by Codex, Claude, Antigravity, and other agents.",
    );
  }
  if (entry.category === "skill") {
    return entry.scope === "global"
      ? msg("Universal skill definition available to agents on this machine.")
      : msg("Project skill definition available to agents in this repository.");
  }
  return entry.scope === "global"
    ? msg("Universal instruction file on this machine.")
    : msg("Project instruction file read by coding agents in this repository.");
}
