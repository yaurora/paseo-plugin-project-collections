import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { normalizeRemoteToProjectKey, scanSubRepos } from "../server/scan";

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

describe("normalizeRemoteToProjectKey", () => {
  it("normalizes SSH and HTTPS GitHub remotes to identical lowercase keys", () => {
    expect(normalizeRemoteToProjectKey("git@github.com:Acme/Web.git")).toBe(
      "remote:github.com/acme/web",
    );
    expect(normalizeRemoteToProjectKey("https://github.com/Acme/Web.git")).toBe(
      "remote:github.com/acme/web",
    );
  });

  it("preserves non-default port and case for non-GitHub hosts", () => {
    expect(normalizeRemoteToProjectKey("ssh://git@git.example.com:2222/Team/Service.git")).toBe(
      "remote:git.example.com:2222/Team/Service",
    );
  });

  it("rejects empty or invalid URLs", () => {
    expect(normalizeRemoteToProjectKey("")).toBeNull();
    expect(normalizeRemoteToProjectKey("not-a-remote")).toBeNull();
  });
});

describe("scanSubRepos", () => {
  it("discovers immediate child git repos and ignores hidden folders and node_modules", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "paseo-col-scan-"));
    tempDirs.push(root);

    await initRepo(path.join(root, "web"), "git@github.com:Acme/Web.git");
    await initRepo(path.join(root, "api"), "https://github.com/Acme/API.git");
    await mkdir(path.join(root, "docs", "guides"), { recursive: true });
    await initRepo(path.join(root, "services", "auth"), "git@github.com:Acme/Auth.git");
    await mkdir(path.join(root, ".hidden-repo", ".git"), { recursive: true });
    await mkdir(path.join(root, "node_modules", "pkg", ".git"), { recursive: true });
    await writeFile(path.join(root, "README.md"), "umbrella");

    const result = await scanSubRepos({ rootPath: root });
    expect(result.rootPath).toBe(path.resolve(root));
    expect(result.subRepos).toEqual([
      {
        name: "api",
        path: path.join(root, "api"),
        remoteKey: "remote:github.com/acme/api",
        isGit: true,
        hasChildren: false,
      },
      {
        name: "docs",
        path: path.join(root, "docs"),
        remoteKey: null,
        isGit: false,
        hasChildren: false,
      },
      {
        name: "services",
        path: path.join(root, "services"),
        remoteKey: null,
        isGit: false,
        hasChildren: true,
      },
      {
        name: "web",
        path: path.join(root, "web"),
        remoteKey: "remote:github.com/acme/web",
        isGit: true,
        hasChildren: false,
      },
    ]);
  });
});
