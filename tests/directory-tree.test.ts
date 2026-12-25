import { describe, expect, it } from "vitest";
import {
  buildNormalizedPathSet,
  filterVisibleChildDirs,
  getParentDirPath,
  getPathBasename,
  isDiscoveredDirExpanded,
  isDiscoveredDirExpandedByDefault,
  isIgnoredDirName,
  resolveWorkspaceDisplayLabel,
  shouldAutoScanInSidebar,
  sortSubRepos,
} from "../shared/directory-tree";
import type { ScannedSubRepo } from "../shared/rpc";

const SAMPLE_REPOS: ScannedSubRepo[] = [
  { name: "docs", path: "/repos/suite/docs", remoteKey: null, isGit: false, hasChildren: true },
  {
    name: "web",
    path: "/repos/suite/web",
    remoteKey: "remote:github.com/acme/web",
    isGit: true,
    hasChildren: true,
  },
  { name: "assets", path: "/repos/suite/assets", remoteKey: null, isGit: false, hasChildren: false },
  {
    name: "api",
    path: "/repos/suite/api",
    remoteKey: "remote:github.com/acme/api",
    isGit: true,
    hasChildren: false,
  },
];

describe("directory-tree helpers", () => {
  it("ignores hidden folders and node_modules", () => {
    expect(isIgnoredDirName(".git")).toBe(true);
    expect(isIgnoredDirName(".venv")).toBe(true);
    expect(isIgnoredDirName("node_modules")).toBe(true);
    expect(isIgnoredDirName("packages")).toBe(false);
  });

  it("sorts git repositories before plain directories alphabetically", () => {
    expect(sortSubRepos(SAMPLE_REPOS).map((r) => r.name)).toEqual([
      "api",
      "web",
      "assets",
      "docs",
    ]);
  });

  it("surfaces only unregistered git repositories and excludes plain non-git directories", () => {
    const registeredPaths = buildNormalizedPathSet(["/repos/suite/web/"]);
    const registeredRemotes = new Set(["remote:github.com/acme/api"]);

    expect(
      filterVisibleChildDirs({
        parentKind: "non_git",
        isCollectionRoot: true,
        scanned: SAMPLE_REPOS,
        registeredPaths,
        registeredRemotes,
      }).map((r) => r.name),
    ).toEqual([]);

    expect(
      filterVisibleChildDirs({
        parentKind: "directory",
        isCollectionRoot: false,
        scanned: SAMPLE_REPOS,
        registeredPaths: new Set(),
        registeredRemotes: new Set(),
      }).map((r) => r.name),
    ).toEqual(["api", "web"]);

    expect(
      filterVisibleChildDirs({
        parentKind: "git",
        isCollectionRoot: false,
        scanned: SAMPLE_REPOS,
        registeredPaths: new Set(),
        registeredRemotes: new Set(),
      }).map((r) => r.name),
    ).toEqual(["api", "web"]);
  });

  it("auto-scans all online projects so nested git repos surface by default", () => {
    expect(shouldAutoScanInSidebar({ isCollectionRoot: true, kind: "git" })).toBe(true);
    expect(shouldAutoScanInSidebar({ isCollectionRoot: false, kind: "non_git" })).toBe(true);
    expect(shouldAutoScanInSidebar({ isCollectionRoot: false, kind: "directory" })).toBe(true);
    expect(shouldAutoScanInSidebar({ isCollectionRoot: false, kind: "git" })).toBe(true);
  });

  it("expands top-level non-git container dirs by default and honors user overrides", () => {
    expect(isDiscoveredDirExpandedByDefault({ depth: 0, isGit: false, hasChildren: true })).toBe(
      true,
    );
    expect(isDiscoveredDirExpandedByDefault({ depth: 0, isGit: true, hasChildren: true })).toBe(
      false,
    );
    expect(isDiscoveredDirExpandedByDefault({ depth: 1, isGit: false, hasChildren: true })).toBe(
      false,
    );
    expect(isDiscoveredDirExpandedByDefault({ depth: 0, isGit: false, hasChildren: false })).toBe(
      false,
    );

    expect(
      isDiscoveredDirExpanded({
        normalizedPath: "/repos/suite/apps",
        depth: 0,
        isGit: false,
        hasChildren: true,
        maxDepth: 6,
        expandedDirs: new Set(),
        collapsedDirs: new Set(),
      }),
    ).toBe(true);

    expect(
      isDiscoveredDirExpanded({
        normalizedPath: "/repos/suite/apps",
        depth: 0,
        isGit: false,
        hasChildren: true,
        maxDepth: 6,
        expandedDirs: new Set(),
        collapsedDirs: new Set(["/repos/suite/apps"]),
      }),
    ).toBe(false);

    expect(
      isDiscoveredDirExpanded({
        normalizedPath: "/repos/suite/apps/web",
        depth: 1,
        isGit: false,
        hasChildren: true,
        maxDepth: 6,
        expandedDirs: new Set(["/repos/suite/apps/web"]),
        collapsedDirs: new Set(),
      }),
    ).toBe(true);
  });

  it("computes parent directory paths safely", () => {
    expect(getParentDirPath("/repos/suite/api")).toBe("/repos/suite");
    expect(getParentDirPath("/repos/suite/api/")).toBe("/repos/suite");
    expect(getParentDirPath("C:\\work\\suite\\web")).toBe("C:\\work\\suite");
    expect(getPathBasename("/repos/suite/docs/")).toBe("docs");
    expect(getPathBasename("C:\\work\\suite\\web\\")).toBe("web");
  });

  it("avoids repeating the folder/project name for untitled workspaces", () => {
    expect(
      resolveWorkspaceDisplayLabel({
        title: "Sync updates",
        name: "docs",
        projectDisplayName: "docs",
        directory: "/repos/suite/docs",
        branch: "main",
      }),
    ).toEqual({ label: "Sync updates", isUntitledFallback: false });

    expect(
      resolveWorkspaceDisplayLabel({
        title: null,
        name: "docs",
        projectDisplayName: "docs",
        directory: "/repos/suite/docs",
        branch: null,
      }),
    ).toEqual({ label: "Untitled session", isUntitledFallback: true });

    expect(
      resolveWorkspaceDisplayLabel({
        title: null,
        name: "agentmesh",
        projectDisplayName: "agentmesh",
        directory: "/repos/PaseoTools/agentmesh",
        branch: "rescue/paseo-mesh-slim",
      }),
    ).toEqual({ label: "rescue/paseo-mesh-slim", isUntitledFallback: true });

    expect(
      resolveWorkspaceDisplayLabel({
        title: null,
        name: "Feature branch",
        projectDisplayName: "docs",
        directory: "/repos/suite/docs",
        branch: null,
      }),
    ).toEqual({ label: "Feature branch", isUntitledFallback: false });
  });
});
