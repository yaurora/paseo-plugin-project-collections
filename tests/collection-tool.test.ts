import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildCollectionSystemPromptHint,
  COLLECTION_CREATE_SESSION_TOOL_NAME,
  enrichCollectionSessionOpen,
  resolveCollectionGitTarget,
} from "../server/collection-tool";

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function initRepo(dir: string, remoteUrl?: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await execFileAsync("git", ["init", dir]);
  if (remoteUrl) {
    await execFileAsync("git", ["-C", dir, "remote", "add", "origin", remoteUrl]);
  }
}

describe("collection-tool", () => {
  it("resolves Git sub-repositories by name or relative path and rejects non-git or escaping paths", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "paseo-col-tool-"));
    tempDirs.push(root);

    await initRepo(path.join(root, "api"), "https://github.com/Acme/API.git");
    await mkdir(path.join(root, "docs"), { recursive: true });

    const byName = await resolveCollectionGitTarget(root, "API");
    expect(byName.name).toBe("api");
    expect(byName.path).toBe(path.join(root, "api"));
    expect(byName.remoteKey).toBe("remote:github.com/acme/api");

    const byRel = await resolveCollectionGitTarget(root, "./api");
    expect(byRel.path).toBe(path.join(root, "api"));

    await expect(resolveCollectionGitTarget(root, "docs")).rejects.toThrow(/not a Git repository/);
    await expect(resolveCollectionGitTarget(root, "../outside")).rejects.toThrow(/outside/);
  });

  it("attaches tool and prompt hint only for interactive sessions in umbrella directories with git repos", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "paseo-col-hook-"));
    tempDirs.push(root);
    await initRepo(path.join(root, "web"), "git@github.com:Acme/Web.git");

    const result = await enrichCollectionSessionOpen({
      cwd: root,
      background: false,
      purpose: "interactive",
      capabilities: {
        tools: true,
        disabledTools: [],
        appendSystemPrompt: true,
        mcpServers: false,
      },
      appendSystemPrompt: ["base"],
      tools: [],
    });

    expect(result?.tools.map((t) => t.name)).toEqual([COLLECTION_CREATE_SESSION_TOOL_NAME]);
    expect(result?.appendSystemPrompt?.[0]).toBe("base");
    expect(result?.appendSystemPrompt?.[1]).toContain("web");
    expect(buildCollectionSystemPromptHint([{ name: "web", path: "/x/web", remoteKey: null }])).toContain(
      COLLECTION_CREATE_SESSION_TOOL_NAME,
    );

    const skippedBg = await enrichCollectionSessionOpen({
      cwd: root,
      background: true,
      purpose: "interactive",
      capabilities: {
        tools: true,
        disabledTools: [],
        appendSystemPrompt: true,
        mcpServers: false,
      },
      tools: [],
    });
    expect(skippedBg).toBeUndefined();
  });
});
