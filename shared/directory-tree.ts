import { normalizePathForContainment, type ProjectKind } from "./aggregate";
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

  // This is a project/repo sidebar, not a file browser: only surface Git repositories.
  const gitRepos = scanned.filter((repo) => {
    if (!repo.isGit) return false;
    const normalized = normalizePathForContainment(repo.path);
    if (registeredPaths.has(normalized)) return false;
    if (repo.remoteKey && registeredRemotes.has(repo.remoteKey)) return false;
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

export function resolveWorkspaceDisplayLabel(input: {
  title: string | null | undefined;
  name: string;
  projectDisplayName?: string | null;
  directory?: string | null;
  branch?: string | null;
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
    const branch = input.branch?.trim();
    if (branch) {
      return { label: branch, isUntitledFallback: true };
    }
    return { label: "Untitled session", isUntitledFallback: true };
  }

  return { label: rawName, isUntitledFallback: false };
}
