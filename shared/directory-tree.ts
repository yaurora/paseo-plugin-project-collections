import { extractRemoteKey, normalizePathForContainment, type ProjectKind } from "./aggregate";
import type { ScannedSubRepo } from "./rpc";

export function isIgnoredDirName(name: string): boolean {
  return name.startsWith(".") || name === "node_modules";
}

export function sortSubRepos(repos: readonly ScannedSubRepo[]): ScannedSubRepo[] {
  return [...repos].sort((left, right) => {
    if (left.isGit !== right.isGit) return left.isGit ? -1 : 1;
    return (
      left.name.localeCompare(right.name, undefined, { sensitivity: "base" }) ||
      left.name.localeCompare(right.name)
    );
  });
}

export function filterVisibleChildDirs(input: {
  parentKind: ProjectKind;
  isCollectionRoot: boolean;
  scanned: readonly ScannedSubRepo[];
  registeredPaths: ReadonlySet<string>;
  registeredRemotes: ReadonlySet<string>;
}): ScannedSubRepo[] {
  const { scanned, registeredPaths, registeredRemotes } = input;
  const normalizedRegisteredRemotes = new Set<string>();
  for (const remote of registeredRemotes) {
    const normalized = extractRemoteKey(remote);
    if (normalized) normalizedRegisteredRemotes.add(normalized);
  }

  // This is a project/repo sidebar, not a file browser: only surface Git repositories.
  const gitRepos = scanned.filter((repo) => {
    if (!repo.isGit) return false;
    const normalized = normalizePathForContainment(repo.path);
    if (registeredPaths.has(normalized)) return false;
    const remoteKey = extractRemoteKey(repo.remoteKey);
    if (remoteKey && normalizedRegisteredRemotes.has(remoteKey)) return false;
    return true;
  });

  return sortSubRepos(gitRepos);
}

export function shouldAutoScanInSidebar(_input: {
  isCollectionRoot: boolean;
  kind: ProjectKind;
}): boolean {
  // Always auto-scan online projects: filterVisibleChildDirs keeps normal git repos
  // clean by surfacing only nested git repos automatically.
  return true;
}

export function isDiscoveredDirExpandedByDefault(input: {
  depth: number;
  isGit: boolean;
  hasChildren: boolean;
}): boolean {
  return input.hasChildren && input.depth === 0 && !input.isGit;
}

export function isDiscoveredDirExpanded(input: {
  normalizedPath: string;
  depth: number;
  isGit: boolean;
  hasChildren: boolean;
  maxDepth: number;
  expandedDirs: ReadonlySet<string>;
  collapsedDirs: ReadonlySet<string>;
}): boolean {
  if (!input.hasChildren || input.depth >= input.maxDepth) return false;
  if (input.collapsedDirs.has(input.normalizedPath)) return false;
  if (input.expandedDirs.has(input.normalizedPath)) return true;
  return isDiscoveredDirExpandedByDefault(input);
}

export function buildNormalizedPathSet(paths: readonly string[]): Set<string> {
  const set = new Set<string>();
  for (const p of paths) {
    const normalized = normalizePathForContainment(p);
    if (normalized) set.add(normalized);
  }
  return set;
}

export function buildScanCacheKey(hostId: string, rootPath: string): string {
  const normalizedHostId = hostId.trim();
  const normalizedPath = normalizePathForContainment(rootPath);
  if (!normalizedHostId || !normalizedPath) return "";
  return JSON.stringify([normalizedHostId, normalizedPath]);
}

export function formatScanError(rawError: string | undefined): {
  message: string;
  isMissing: boolean;
} {
  const stripped = (rawError ?? "")
    .replace(/^Request failed:\s*/i, "")
    .replace(/\s*\brequestType=[^\s]+(?:\s+code=[^\s]+)?\s*$/i, "")
    .replace(/\s*\bcode=[^\s]+\s*$/i, "")
    .trim();
  const isMissing = /\bENOENT\b|no such file or directory/i.test(stripped);
  return { message: stripped, isMissing };
}

export function shouldRenderSidebarScanError(input: {
  isCollectionRoot: boolean;
  isMissing: boolean;
  suppressScanError: boolean;
}): boolean {
  if (input.suppressScanError) return false;
  if (!input.isMissing) return true;
  return input.isCollectionRoot;
}

export function selectScanPlacement<
  T extends { hostId: string; rootPath: string; isHostOnline: boolean },
>(
  placements: readonly T[],
  activeHostId: string | null,
  options?: {
    pluginHostId?: string | null;
    isErrored?: (hostId: string, rootPath: string) => boolean;
  },
): T | null {
  if (placements.length === 0) return null;
  const pluginHostId = options?.pluginHostId ?? null;
  const hasOnlinePluginHost =
    pluginHostId !== null &&
    placements.some((p) => p.isHostOnline && p.hostId === pluginHostId);
  const primaryHost = hasOnlinePluginHost
    ? pluginHostId
    : (placements.find((p) => p.isHostOnline && p.hostId === activeHostId)?.hostId ??
      placements.find((p) => p.isHostOnline)?.hostId ??
      placements[0]!.hostId);
  const sameHostOnline = placements.filter((p) => p.isHostOnline && p.hostId === primaryHost);
  if (sameHostOnline.length > 0) {
    if (options?.isErrored) {
      const nonErrored = sameHostOnline.find(
        (p) => !options.isErrored!(p.hostId, p.rootPath),
      );
      if (nonErrored) return nonErrored;
    }
    return sameHostOnline[0]!;
  }
  return placements[0] ?? null;
}

export function getParentDirPath(rawPath: string): string {
  const trimmed = rawPath.replace(/[\\/]+$/u, "");
  const index = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (index <= 0) return trimmed || "/";
  return trimmed.slice(0, index);
}

export function getPathBasename(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/[\\/]+$/u, "");
  if (!trimmed) return "";
  const index = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return index >= 0 ? trimmed.slice(index + 1) : trimmed;
}

export function formatWorkspaceFallbackTag(input: {
  createdAt?: string | null;
  id?: string | null;
}): string | null {
  const parts: string[] = [];
  const createdAt = input.createdAt?.trim();
  if (createdAt) {
    const date = new Date(createdAt);
    if (!Number.isNaN(date.getTime())) {
      const pad = (n: number) => String(n).padStart(2, "0");
      parts.push(`${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`);
    }
  }
  const id = input.id?.trim();
  if (id) {
    parts.push(`#${id.slice(-4)}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function resolveWorkspaceDisplayLabel(input: {
  title: string | null | undefined;
  name: string;
  projectDisplayName?: string | null;
  directory?: string | null;
  branch?: string | null;
  agentTitle?: string | null;
}): { label: string; isUntitledFallback: boolean } {
  const explicitTitle = input.title?.trim();
  if (explicitTitle) {
    return { label: explicitTitle, isUntitledFallback: false };
  }
  const rawName = input.name.trim();
  const baseName = input.directory ? getPathBasename(input.directory) : "";
  const matchesProject =
    Boolean(input.projectDisplayName) && rawName === input.projectDisplayName?.trim();
  const matchesDir = Boolean(baseName) && rawName === baseName;

  if (!rawName || matchesProject || matchesDir) {
    const agentTitle = input.agentTitle?.trim();
    if (agentTitle) {
      return { label: agentTitle, isUntitledFallback: true };
    }
    const branch = input.branch?.trim();
    if (branch) {
      return { label: branch, isUntitledFallback: true };
    }
    return { label: "Untitled session", isUntitledFallback: true };
  }

  return { label: rawName, isUntitledFallback: false };
}
