export interface ExportableTimelineEntry {
  timestamp: string;
  provider?: string;
  item: Record<string, unknown>;
}

export interface ExportableSession {
  agentId: string;
  title: string | null;
  provider: string;
  model: string | null;
  createdAt?: string;
  entries: readonly ExportableTimelineEntry[];
}

export interface SessionExportMeta {
  workspaceTitle: string;
  projectName: string | null;
  directory: string;
  branch: string | null;
  hostLabel: string;
  exportedAt: string;
}

export interface SessionExportOptions {
  includeToolCalls: boolean;
  includeReasoning: boolean;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function formatToolCallSummary(item: Record<string, unknown>): string {
  const name = asString(item.name) || "tool";
  const status = asString(item.status) || "unknown";
  const detail = item.detail;
  let hint = "";
  if (detail && typeof detail === "object") {
    const record = detail as Record<string, unknown>;
    const detailType = asString(record.type);
    if (detailType === "shell") {
      hint = asString(record.command);
    } else if (detailType === "read" || detailType === "edit" || detailType === "write") {
      hint = asString(record.filePath);
    } else if (detailType === "search") {
      hint = asString(record.query);
    } else if (detailType === "fetch") {
      hint = asString(record.url);
    } else if (detailType === "sub_agent") {
      hint = asString(record.description);
    } else if (detailType === "plan" || detailType === "plain_text") {
      hint = asString(record.text) || asString(record.label);
    }
  }
  const compactHint = hint.replace(/\s+/g, " ").trim().slice(0, 140);
  return compactHint ? `- Tool: \`${name}\` (${status}) — ${compactHint}` : `- Tool: \`${name}\` (${status})`;
}

function renderEntryMarkdown(
  entry: ExportableTimelineEntry,
  options: SessionExportOptions,
): string | null {
  const { item } = entry;
  const type = asString(item.type);

  if (type === "user_message") {
    const text = asString(item.text).trim();
    return text ? `### User\n\n${text}` : null;
  }
  if (type === "assistant_message") {
    const text = asString(item.text).trim();
    return text ? `### Assistant\n\n${text}` : null;
  }
  if (type === "reasoning") {
    if (!options.includeReasoning) return null;
    const text = asString(item.text).trim();
    if (!text) return null;
    const quoted = text
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n");
    return `#### Reasoning\n\n${quoted}`;
  }
  if (type === "tool_call") {
    if (!options.includeToolCalls) return null;
    return formatToolCallSummary(item);
  }
  if (type === "error") {
    const msg = asString(item.message).trim();
    return msg ? `> **Error:** ${msg}` : null;
  }
  if (type === "notification") {
    const msg = asString(item.message).trim();
    const level = asString(item.level) || "info";
    return msg ? `> **${level.toUpperCase()}:** ${msg}` : null;
  }
  if (type === "todo" && Array.isArray(item.items)) {
    const lines = item.items
      .filter((todo): todo is Record<string, unknown> => Boolean(todo && typeof todo === "object"))
      .map((todo) => `- [${todo.completed ? "x" : " "}] ${asString(todo.text)}`);
    return lines.length > 0 ? `#### Tasks\n\n${lines.join("\n")}` : null;
  }
  return null;
}

function filterEntriesForJson(
  entries: readonly ExportableTimelineEntry[],
  options: SessionExportOptions,
): ExportableTimelineEntry[] {
  return entries.filter((entry) => {
    const type = asString(entry.item.type);
    if (type === "tool_call" && !options.includeToolCalls) return false;
    if (type === "reasoning" && !options.includeReasoning) return false;
    return true;
  });
}

export function formatSessionsAsMarkdown(
  meta: SessionExportMeta,
  sessions: readonly ExportableSession[],
  options: SessionExportOptions,
): string {
  const headerLines = [
    `# ${meta.workspaceTitle}`,
    "",
    `- **Project:** ${meta.projectName ?? "(none)"}`,
    `- **Host:** ${meta.hostLabel}`,
    `- **Directory:** \`${meta.directory}\``,
  ];
  if (meta.branch) {
    headerLines.push(`- **Branch:** \`${meta.branch}\``);
  }
  headerLines.push(`- **Exported at:** ${meta.exportedAt}`);

  const blocks: string[] = [headerLines.join("\n")];

  for (const session of sessions) {
    const title = session.title?.trim() || session.agentId;
    const modelPart = session.model ? `${session.provider}/${session.model}` : session.provider;
    const sessionLines = [
      "---",
      "",
      `## Session: ${title}`,
      "",
      `- **Agent ID:** \`${session.agentId}\``,
      `- **Model:** \`${modelPart}\``,
    ];
    if (session.createdAt) {
      sessionLines.push(`- **Created at:** ${session.createdAt}`);
    }
    sessionLines.push("");

    const renderedEntries: string[] = [];
    for (const entry of session.entries) {
      const rendered = renderEntryMarkdown(entry, options);
      if (rendered) renderedEntries.push(rendered);
    }

    if (renderedEntries.length === 0) {
      sessionLines.push("_No matching messages in this session._");
    } else {
      sessionLines.push(renderedEntries.join("\n\n"));
    }
    blocks.push(sessionLines.join("\n"));
  }

  return `${blocks.join("\n\n")}\n`;
}

export function formatSessionsAsJson(
  meta: SessionExportMeta,
  sessions: readonly ExportableSession[],
  options: SessionExportOptions,
): string {
  const payload = {
    meta,
    options,
    sessions: sessions.map((session) => ({
      agentId: session.agentId,
      title: session.title,
      provider: session.provider,
      model: session.model,
      ...(session.createdAt ? { createdAt: session.createdAt } : {}),
      entries: filterEntriesForJson(session.entries, options),
    })),
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export function buildHandoffPrompt(input: {
  mode: "handoff" | "move";
  meta: SessionExportMeta;
  sessions: readonly ExportableSession[];
  instructions?: string;
  maxChars?: number;
}): string {
  const maxChars = input.maxChars ?? (input.mode === "move" ? 28_000 : 24_000);
  const heading =
    input.mode === "move" ? "# Moved Session Context" : "# Session Handoff";
  const intro =
    input.mode === "move"
      ? "This session was moved from another workspace/project. Continue the task seamlessly using the transferred context below."
      : "You are taking over an in-progress task from a previous session with zero prior context. Review the context and history below carefully, then continue according to the instructions.";

  const contextLines = [
    "## Source Context",
    `- Workspace: ${input.meta.workspaceTitle}`,
    `- Project: ${input.meta.projectName ?? "(none)"}`,
    `- Host: ${input.meta.hostLabel}`,
    `- Directory: \`${input.meta.directory}\``,
  ];
  if (input.meta.branch) {
    contextLines.push(`- Branch: \`${input.meta.branch}\``);
  }

  const trimmedInstructions = input.instructions?.trim() ?? "";
  const instructionsSection = trimmedInstructions
    ? `## Instructions\n\n${trimmedInstructions}`
    : "";

  const rawTurns: string[] = [];
  for (const session of input.sessions) {
    const title = session.title?.trim() || session.agentId;
    if (input.sessions.length > 1) {
      rawTurns.push(`### [Session: ${title} (${session.provider}${session.model ? `/${session.model}` : ""})]`);
    }
    for (const entry of session.entries) {
      const rendered = renderEntryMarkdown(entry, {
        includeToolCalls: true,
        includeReasoning: false,
      });
      if (rendered) {
        rawTurns.push(rendered);
      }
    }
  }

  const headerParts = [heading, intro, contextLines.join("\n")];
  if (instructionsSection) headerParts.push(instructionsSection);
  headerParts.push("## Conversation History");
  const prefix = `${headerParts.join("\n\n")}\n\n`;

  const remainingBudget = Math.max(1000, maxChars - prefix.length);
  const keptFromEnd: string[] = [];
  let used = 0;
  let truncated = false;

  for (let i = rawTurns.length - 1; i >= 0; i -= 1) {
    const piece = rawTurns[i]!;
    const cost = piece.length + 2;
    if (keptFromEnd.length > 0 && used + cost > remainingBudget) {
      truncated = true;
      break;
    }
    keptFromEnd.push(
      piece.length > remainingBudget ? `${piece.slice(0, remainingBudget - 20)}\n...[truncated]` : piece,
    );
    used += Math.min(cost, remainingBudget);
    if (piece.length > remainingBudget && i > 0) {
      truncated = true;
      break;
    }
  }

  keptFromEnd.reverse();
  const bodyLines = truncated
    ? ["_Note: Earlier turns were omitted to stay within the transfer context budget._", ...keptFromEnd]
    : keptFromEnd;

  if (bodyLines.length === 0) {
    bodyLines.push("_No prior conversation messages were found in the selected session._");
  }

  return `${prefix}${bodyLines.join("\n\n")}\n`;
}

export function suggestExportFilename(
  workspaceTitle: string,
  format: "md" | "json",
  dateIso: string = new Date().toISOString(),
): string {
  const datePart = dateIso.slice(0, 10).replace(/[^0-9-]/g, "") || "export";
  const slug = workspaceTitle
    .trim()
    .toLowerCase()
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/[^\p{L}\p{N}_-]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const base = slug || "session";
  return `${base}-${datePart}.${format}`;
}
