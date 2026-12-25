import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { exportSessionFile } from "../server/export-file";
import {
  buildHandoffPrompt,
  formatSessionsAsJson,
  formatSessionsAsMarkdown,
  suggestExportFilename,
  type ExportableSession,
  type SessionExportMeta,
} from "../shared/session-export";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const SAMPLE_META: SessionExportMeta = {
  workspaceTitle: "Fix sidebar flattening",
  projectName: "Paseo",
  directory: "/Users/yang/repos/Paseo",
  branch: "feat/collections",
  hostLabel: "My MacBook",
  exportedAt: "2026-12-25T10:30:00.000Z",
};

const SAMPLE_SESSIONS: ExportableSession[] = [
  {
    agentId: "agt_1",
    title: "Investigate Tools collection",
    provider: "claude",
    model: "claude-opus-4-5",
    createdAt: "2026-12-25T09:00:00.000Z",
    entries: [
      {
        timestamp: "2026-12-25T09:00:01.000Z",
        item: { type: "user_message", text: "Why are all projects under Top-level?" },
      },
      {
        timestamp: "2026-12-25T09:00:02.000Z",
        item: { type: "reasoning", text: "Check collections.json first." },
      },
      {
        timestamp: "2026-12-25T09:00:03.000Z",
        item: {
          type: "tool_call",
          name: "read_file",
          status: "completed",
          detail: { type: "read", filePath: "/Users/yang/repos/Paseo/shared/aggregate.ts" },
        },
      },
      {
        timestamp: "2026-12-25T09:00:04.000Z",
        item: {
          type: "assistant_message",
          text: "Four projects on the same host were saved in rootBindings.",
        },
      },
    ],
  },
];

describe("session export formatters", () => {
  it("formats Markdown respecting includeToolCalls and includeReasoning", () => {
    const mdBasic = formatSessionsAsMarkdown(SAMPLE_META, SAMPLE_SESSIONS, {
      includeToolCalls: false,
      includeReasoning: false,
    });
    expect(mdBasic).toContain("# Fix sidebar flattening");
    expect(mdBasic).toContain("- **Project:** Paseo");
    expect(mdBasic).toContain("Why are all projects under Top-level?");
    expect(mdBasic).toContain("Four projects on the same host were saved in rootBindings.");
    expect(mdBasic).not.toContain("Check collections.json first.");
    expect(mdBasic).not.toContain("Tool: `read_file`");

    const mdFull = formatSessionsAsMarkdown(SAMPLE_META, SAMPLE_SESSIONS, {
      includeToolCalls: true,
      includeReasoning: true,
    });
    expect(mdFull).toContain("#### Reasoning");
    expect(mdFull).toContain("> Check collections.json first.");
    expect(mdFull).toContain("- Tool: `read_file` (completed)");
  });

  it("formats JSON with filtered entries", () => {
    const jsonText = formatSessionsAsJson(SAMPLE_META, SAMPLE_SESSIONS, {
      includeToolCalls: false,
      includeReasoning: false,
    });
    const parsed = JSON.parse(jsonText) as {
      meta: SessionExportMeta;
      sessions: Array<{ entries: Array<{ item: { type: string } }> }>;
    };
    expect(parsed.meta.projectName).toBe("Paseo");
    expect(parsed.sessions[0]!.entries.map((e) => e.item.type)).toEqual([
      "user_message",
      "assistant_message",
    ]);
  });

  it("builds handoff and move prompts with instructions and tail truncation", () => {
    const handoff = buildHandoffPrompt({
      mode: "handoff",
      meta: SAMPLE_META,
      sessions: SAMPLE_SESSIONS,
      instructions: "Add regression tests and push.",
    });
    expect(handoff).toContain("# Session Handoff");
    expect(handoff).toContain("## Instructions\n\nAdd regression tests and push.");
    expect(handoff).toContain("Four projects on the same host were saved in rootBindings.");

    const longSessions: ExportableSession[] = [
      {
        agentId: "agt_long",
        title: "Long",
        provider: "claude",
        model: "opus",
        entries: Array.from({ length: 40 }, (_, i) => ({
          timestamp: "2026-12-25T09:00:00.000Z",
          item: { type: "user_message", text: `turn-${i} ${"x".repeat(80)}` },
        })),
      },
    ];
    const truncatedMove = buildHandoffPrompt({
      mode: "move",
      meta: SAMPLE_META,
      sessions: longSessions,
      maxChars: 1200,
    });
    expect(truncatedMove).toContain("# Moved Session Context");
    expect(truncatedMove).toContain("Earlier turns were omitted");
    expect(truncatedMove).toContain("turn-39");
    expect(truncatedMove).not.toContain("turn-0 ");
  });

  it("sanitizes filenames safely across CJK, spaces, and slashes", () => {
    expect(suggestExportFilename("调研 Paseo / Project Collection", "md", "2026-12-25T10:00:00Z")).toBe(
      "调研-paseo-project-collection-2026-12-25.md",
    );
    expect(suggestExportFilename("///", "json", "2026-12-25T10:00:00Z")).toBe(
      "session-2026-12-25.json",
    );
  });
});

describe("exportSessionFile", () => {
  it("writes content atomically and creates missing target directories", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "paseo-export-"));
    tempDirs.push(root);
    const dir = path.join(root, "nested", "exports");

    const result = await exportSessionFile({
      directory: dir,
      filename: "session.md",
      content: "# Hello\n",
    });

    expect(result.filePath).toBe(path.join(dir, "session.md"));
    expect(result.byteLength).toBe(Buffer.byteLength("# Hello\n", "utf8"));
    expect(await readFile(result.filePath, "utf8")).toBe("# Hello\n");
  });

  it("rejects path-traversal filenames", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "paseo-export-"));
    tempDirs.push(root);

    await expect(
      exportSessionFile({ directory: root, filename: "../escape.md", content: "bad" }),
    ).rejects.toThrow("Invalid export filename");
    await expect(
      exportSessionFile({ directory: root, filename: "sub/file.md", content: "bad" }),
    ).rejects.toThrow("Invalid export filename");
  });
});
