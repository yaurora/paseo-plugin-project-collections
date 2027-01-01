import { describe, expect, it } from "vitest";
import {
  buildNormalizedPathSet,
  buildScanCacheKey,
  filterVisibleChildDirs,
  formatScanError,
  formatWorkspaceFallbackTag,
  getParentDirPath,
  getPathBasename,
  isDiscoveredDirExpanded,
  isDiscoveredDirExpandedByDefault,
  isIgnoredDirName,
  resolveWorkspaceDisplayLabel,
  selectScanPlacement,
  shouldAutoScanInSidebar,
  shouldRenderSidebarScanError,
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

    expect(
      filterVisibleChildDirs({
        parentKind: "non_git",
        isCollectionRoot: true,
        scanned: [
          {
            name: "opc",
            path: "/repos/PerfectChina/opc",
            remoteKey: "remote:dev.azure.com/SDC-South/Internal/_git/OPC",
            isGit: true,
            hasChildren: false,
          },
        ],
        registeredPaths: new Set(),
        registeredRemotes: new Set(["remote:dev.azure.com/sdc-south/internal/_git/opc"]),
      }),
    ).toEqual([]);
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

  it("strips RPC transport noise and flags missing directories in scan errors", () => {
    expect(
      formatScanError(
        "Request failed: ENOENT: no such file or directory, stat '/Users/yang/repos/PerfectBuddy'\nrequestType=plugin.rpc.invoke.request code=handler_error",
      ),
    ).toEqual({
      message: "ENOENT: no such file or directory, stat '/Users/yang/repos/PerfectBuddy'",
      isMissing: true,
    });
    expect(
      formatScanError("Request failed: EPERM: denied code=handler_error requestType=plugin.rpc.invoke.request"),
    ).toEqual({
      message: "EPERM: denied",
      isMissing: false,
    });
    expect(formatScanError("Request failed: EACCES: permission denied")).toEqual({
      message: "EACCES: permission denied",
      isMissing: false,
    });
    expect(formatScanError(undefined)).toEqual({ message: "", isMissing: false });
  });

  it("prefers plugin host placement over activeHostId and skips errored same-host paths", () => {
    const placements = [
      { hostId: "remote", rootPath: "/Users/deven/repos/agentmesh", isHostOnline: true },
      { hostId: "local", rootPath: "/Users/yang/repos/PerfectBuddy", isHostOnline: true },
      { hostId: "local", rootPath: "/Users/yang/repos/PerfectChina/perfect-buddy", isHostOnline: true },
    ];
    expect(selectScanPlacement([], "remote", { pluginHostId: "local" })).toBeNull();
    expect(selectScanPlacement(placements, "remote", { pluginHostId: "local" })?.rootPath).toBe(
      "/Users/yang/repos/PerfectBuddy",
    );
    expect(
      selectScanPlacement(placements, "remote", {
        pluginHostId: "local",
        isErrored: (_h, p) => p === "/Users/yang/repos/PerfectBuddy",
      })?.rootPath,
    ).toBe("/Users/yang/repos/PerfectChina/perfect-buddy");
    expect(
      selectScanPlacement(placements, "remote", {
        pluginHostId: "local",
        isErrored: () => true,
      })?.rootPath,
    ).toBe("/Users/yang/repos/PerfectBuddy");
    expect(
      selectScanPlacement(
        [
          { hostId: "local", rootPath: "/local", isHostOnline: false },
          { hostId: "remote", rootPath: "/remote", isHostOnline: true },
        ],
        "remote",
        { pluginHostId: "local" },
      )?.rootPath,
    ).toBe("/remote");
    expect(
      selectScanPlacement(
        [
          { hostId: "other", rootPath: "/other", isHostOnline: true },
          { hostId: "remote", rootPath: "/remote", isHostOnline: true },
        ],
        "remote",
        { pluginHostId: null, isErrored: (h) => h === "remote" },
      )?.rootPath,
    ).toBe("/remote");
    expect(
      selectScanPlacement(
        [
          { hostId: "a", rootPath: "/a", isHostOnline: false },
          { hostId: "b", rootPath: "/b", isHostOnline: false },
        ],
        "b",
        { pluginHostId: "b" },
      )?.rootPath,
    ).toBe("/a");
  });

  it("suppresses sidebar scan error cards for missing non-root dirs while keeping root and real errors", () => {
    expect(
      shouldRenderSidebarScanError({
        isCollectionRoot: false,
        isMissing: true,
        suppressScanError: false,
      }),
    ).toBe(false);
    expect(
      shouldRenderSidebarScanError({
        isCollectionRoot: true,
        isMissing: true,
        suppressScanError: false,
      }),
    ).toBe(true);
    expect(
      shouldRenderSidebarScanError({
        isCollectionRoot: false,
        isMissing: false,
        suppressScanError: false,
      }),
    ).toBe(true);
    expect(
      shouldRenderSidebarScanError({
        isCollectionRoot: true,
        isMissing: false,
        suppressScanError: true,
      }),
    ).toBe(false);
  });

  it("keys directory scan cache by hostId and normalized path without collisions", () => {
    expect(buildScanCacheKey("host-a", "/repos/suite/")).toBe(
      buildScanCacheKey("host-a", "/repos/suite"),
    );
    expect(buildScanCacheKey("host-a", "/repos/suite")).not.toBe(
      buildScanCacheKey("host-b", "/repos/suite"),
    );
    expect(buildScanCacheKey("a:b", "/c")).not.toBe(buildScanCacheKey("a", "b:/c"));
    expect(buildScanCacheKey("", "/repos/suite")).toBe("");
    expect(buildScanCacheKey("host-a", "")).toBe("");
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

    expect(
      resolveWorkspaceDisplayLabel({
        title: null,
        name: "PerfectChina",
        projectDisplayName: "PerfectChina",
        directory: "/repos/PerfectChina",
        branch: null,
        agentTitle: "Sync updates with mac-a",
      }),
    ).toEqual({ label: "Sync updates with mac-a", isUntitledFallback: true });

    expect(
      resolveWorkspaceDisplayLabel({
        title: null,
        name: "ai-portal",
        projectDisplayName: "ai-portal",
        directory: "/repos/PerfectChina/ai-portal",
        branch: "main",
        agentTitle: "Check helm chart",
      }),
    ).toEqual({ label: "Check helm chart", isUntitledFallback: true });
  });

  it("formats compact fallback tags for indistinguishable untitled workspaces", () => {
    const tag = formatWorkspaceFallbackTag({
      createdAt: "2026-12-26T08:05:00.000Z",
      id: "wks_a30f0c4c581144b8",
    });
    expect(tag).toMatch(/^\d{2}-\d{2} \d{2}:\d{2} · #44b8$/);
    expect(formatWorkspaceFallbackTag({ createdAt: null, id: "wks_a30f0c4c581144b8" })).toBe(
      "#44b8",
    );
    expect(formatWorkspaceFallbackTag({ createdAt: "invalid", id: "wks_1234" })).toBe("#1234");
    expect(formatWorkspaceFallbackTag({ createdAt: null, id: null })).toBeNull();
  });
});
