import { opendir, readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { RpcInput } from "@getpaseo/plugin";
import { execCommand } from "@getpaseo/plugin/server";
import { isIgnoredDirName } from "../shared/directory-tree";
import type { ScannedSubRepo, scanSubReposRpc } from "../shared/rpc";

const MAX_SCAN_ENTRIES = 200;
const GIT_TIMEOUT_MS = 3000;
const GIT_CONCURRENCY = 8;
const GITHUB_HOSTS = new Set(["github.com", "www.github.com", "ssh.github.com"]);
const DEFAULT_PORT_BY_PROTOCOL: Record<string, string> = {
  "https:": "443",
  "http:": "80",
  "ssh:": "22",
  "git:": "9418",
};

function normalizeHost(host: string): string {
  return host.trim().replace(/\.+$/u, "").toLowerCase();
}

function normalizeRemotePath(remotePath: string): string | null {
  let normalized = remotePath.trim().replace(/^\/+|\/+$/gu, "");
  if (normalized.endsWith(".git")) normalized = normalized.slice(0, -4);
  return normalized || null;
}

function isValidRemoteHost(host: string): boolean {
  return /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/u.test(host);
}

/**
 * Normalizes SSH/HTTPS/Git remote URLs to Paseo's `remote:<host>[:<port>]/<path>` key format.
 */
export function normalizeRemoteToProjectKey(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim();
  if (!trimmed) return null;

  let host: string | null = null;
  let port: string | undefined;
  let remotePath: string | null = null;

  const scpLike = trimmed.includes("://") ? null : trimmed.match(/^[^@]+@([^:]+):(.+)$/u);
  if (scpLike) {
    const candidateHost = normalizeHost(scpLike[1] ?? "");
    const candidatePath = normalizeRemotePath(scpLike[2] ?? "");
    if (!isValidRemoteHost(candidateHost) || !candidatePath) return null;
    host = candidateHost;
    remotePath = candidatePath;
  } else {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    const protocol = parsed.protocol.toLowerCase();
    if (!(protocol in DEFAULT_PORT_BY_PROTOCOL)) return null;

    const candidateHost = normalizeHost(parsed.hostname);
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(parsed.pathname);
    } catch {
      return null;
    }
    const candidatePath = normalizeRemotePath(decodedPath);
    const validHost = candidateHost.startsWith("[") || isValidRemoteHost(candidateHost);
    if (!validHost || !candidatePath) return null;

    host = candidateHost;
    port =
      parsed.port && parsed.port !== DEFAULT_PORT_BY_PROTOCOL[protocol] ? parsed.port : undefined;
    remotePath = candidatePath;
  }

  const hostWithPort = port ? `${host}:${port}` : host;
  const keyPath = GITHUB_HOSTS.has(host) ? remotePath.toLowerCase() : remotePath;
  return `remote:${hostWithPort}/${keyPath}`;
}

async function hasGitMarker(dirPath: string): Promise<boolean> {
  try {
    await stat(path.join(dirPath, ".git"));
    return true;
  } catch {
    return false;
  }
}

async function hasChildGitRepo(dirPath: string): Promise<boolean> {
  let dirHandle;
  try {
    dirHandle = await opendir(dirPath);
    for await (const entry of dirHandle) {
      if (entry.isDirectory() && !isIgnoredDirName(entry.name)) {
        if (await hasGitMarker(path.join(dirPath, entry.name))) {
          return true;
        }
      }
    }
    return false;
  } catch {
    return false;
  } finally {
    if (dirHandle) {
      await dirHandle.close().catch(() => {});
    }
  }
}

async function readOriginRemoteKey(dirPath: string): Promise<string | null> {
  try {
    const { stdout } = await execCommand("git", ["-C", dirPath, "remote", "get-url", "origin"], {
      timeout: GIT_TIMEOUT_MS,
      shell: false,
    });
    return normalizeRemoteToProjectKey(stdout);
  } catch {
    return null;
  }
}

export async function scanSubRepos({
  rootPath,
}: RpcInput<typeof scanSubReposRpc>): Promise<{ rootPath: string; subRepos: ScannedSubRepo[] }> {
  const resolvedRoot = path.resolve(rootPath);
  const rootStat = await stat(resolvedRoot);
  if (!rootStat.isDirectory()) {
    throw new Error(`Path is not a directory: ${resolvedRoot}`);
  }

  const entries = await readdir(resolvedRoot, { withFileTypes: true });
  const candidates = entries
    .filter((entry) => entry.isDirectory() && !isIgnoredDirName(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
    .slice(0, MAX_SCAN_ENTRIES);

  const results: ScannedSubRepo[] = new Array(candidates.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < candidates.length) {
      const index = cursor;
      cursor += 1;
      const entry = candidates[index];
      if (!entry) continue;
      const childPath = path.join(resolvedRoot, entry.name);
      const [isGit, hasChildren] = await Promise.all([
        hasGitMarker(childPath),
        hasChildGitRepo(childPath),
      ]);
      const remoteKey = isGit ? await readOriginRemoteKey(childPath) : null;
      results[index] = {
        name: entry.name,
        path: childPath,
        remoteKey,
        isGit,
        hasChildren,
      };
    }
  }

  const workerCount = Math.min(GIT_CONCURRENCY, Math.max(1, candidates.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return {
    rootPath: resolvedRoot,
    subRepos: results.filter((item): item is ScannedSubRepo => Boolean(item)),
  };
}
