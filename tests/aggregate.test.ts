import { describe, expect, it } from "vitest";
import {
  aggregateIndicator,
  buildCollectionDisplayLabels,
  buildProjectCollections,
  extractRemoteKey,
  isStrictParentPath,
  normalizePathForContainment,
  projectBindingKey,
  type HostProjectRecord,
} from "../shared/aggregate";
import { DEFAULT_COLLECTIONS_CONFIG, type CollectionsConfigValues } from "../shared/settings";

function makeProject(overrides: Partial<HostProjectRecord> & { hostId: string; projectId: string; rootPath: string }): HostProjectRecord {
  const parts = overrides.rootPath.split(/[\\/]/).filter(Boolean);
  return {
    hostLabel: overrides.hostId,
    displayName: parts[parts.length - 1] ?? overrides.projectId,
    kind: "git",
    projectKey: null,
    isHostOnline: true,
    ...overrides,
  };
}

describe("path containment helpers", () => {
  it("normalizes POSIX and Windows paths safely", () => {
    expect(normalizePathForContainment("/Users/yang/repos/suite///")).toBe("/Users/yang/repos/suite");
    expect(normalizePathForContainment("C:\\work\\suite\\")).toBe("c:/work/suite");
    expect(normalizePathForContainment("/")).toBe("/");
  });

  it("enforces strict path-boundary containment", () => {
    expect(isStrictParentPath("/a/suite", "/a/suite/web")).toBe(true);
    expect(isStrictParentPath("/a/suite/", "/a/suite/api/sub")).toBe(true);
    expect(isStrictParentPath("/a/suite", "/a/suite")).toBe(false);
    expect(isStrictParentPath("/a/suite", "/a/suite-v2/web")).toBe(false);
    expect(isStrictParentPath("C:\\work\\suite", "c:/work/suite/api")).toBe(true);
    expect(isStrictParentPath("C:\\work\\suite", "c:/work/suite2/api")).toBe(false);
  });
});

describe("aggregateIndicator", () => {
  it("uses exact urgency priority", () => {
    expect(aggregateIndicator(["done", "attention"])).toBe("attention");
    expect(aggregateIndicator(["done", "waiting", "attention"])).toBe("waiting");
    expect(aggregateIndicator(["waiting", "running"])).toBe("running");
    expect(aggregateIndicator(["running", "failed"])).toBe("failed");
    expect(aggregateIndicator(["failed", "needs_input"])).toBe("needs_input");
    expect(aggregateIndicator([])).toBeNull();
  });
});

describe("buildProjectCollections", () => {
  it("picks deepest strict ancestor on the same host", () => {
    const tree = buildProjectCollections({
      config: DEFAULT_COLLECTIONS_CONFIG,
      projects: [
        makeProject({ hostId: "mac", projectId: "p_root", rootPath: "/repos", kind: "non_git" }),
        makeProject({ hostId: "mac", projectId: "p_suite", rootPath: "/repos/suite", kind: "non_git" }),
        makeProject({
          hostId: "mac",
          projectId: "p_web",
          rootPath: "/repos/suite/web",
          projectKey: "remote:github.com/acme/web",
        }),
        makeProject({
          hostId: "mac",
          projectId: "p_sibling",
          rootPath: "/repos/suite-v2/app",
          projectKey: "remote:github.com/acme/app",
        }),
      ],
    });

    expect(tree.collections).toHaveLength(2);
    const suite = tree.collections.find((c) => c.displayName === "suite");
    expect(suite).toBeDefined();
    expect(suite?.subProjects.map((s) => s.displayName)).toEqual(["web"]);
    const repos = tree.collections.find((c) => c.displayName === "repos");
    expect(repos?.subProjects.map((s) => s.displayName)).toEqual(["app"]);
  });

  it("clusters differently named umbrella dirs across machines by child remote fingerprint overlap", () => {
    const tree = buildProjectCollections({
      config: DEFAULT_COLLECTIONS_CONFIG,
      projects: [
        makeProject({ hostId: "mac", projectId: "m_root", rootPath: "/Users/yang/repos/suite", kind: "non_git" }),
        makeProject({
          hostId: "mac",
          projectId: "m_web",
          rootPath: "/Users/yang/repos/suite/web",
          projectKey: "remote:github.com/acme/web",
        }),
        makeProject({
          hostId: "mac",
          projectId: "m_api",
          rootPath: "/Users/yang/repos/suite/api",
          projectKey: "remote:github.com/acme/api",
        }),
        makeProject({
          hostId: "linux",
          projectId: "l_root",
          rootPath: "/srv/work/platform-prod",
          kind: "non_git",
        }),
        makeProject({
          hostId: "linux",
          projectId: "l_web",
          rootPath: "/srv/work/platform-prod/web",
          projectKey: "remote:github.com/acme/web",
        }),
        makeProject({
          hostId: "linux",
          projectId: "l_api",
          rootPath: "/srv/work/platform-prod/api",
          projectKey: "remote:github.com/acme/api",
        }),
        makeProject({
          hostId: "linux",
          projectId: "l_cli",
          rootPath: "/srv/work/platform-prod/cli",
          projectKey: "remote:github.com/acme/cli",
        }),
      ],
    });

    expect(tree.collections).toHaveLength(1);
    const col = tree.collections[0]!;
    expect(col.topLevelPlacements.map((p) => p.hostId).sort()).toEqual(["linux", "mac"]);
    expect(col.subProjects.map((s) => s.displayName)).toEqual(["api", "cli", "web"]);
    const web = col.subProjects.find((s) => s.displayName === "web")!;
    expect(web.placements.map((p) => p.hostId).sort()).toEqual(["linux", "mac"]);
    expect(tree.standaloneProjects).toHaveLength(0);
  });

  it("does not merge umbrellas when overlap ratio is below 50%", () => {
    const tree = buildProjectCollections({
      config: DEFAULT_COLLECTIONS_CONFIG,
      projects: [
        makeProject({ hostId: "mac", projectId: "m_root", rootPath: "/mac/a", kind: "non_git" }),
        makeProject({ hostId: "mac", projectId: "m1", rootPath: "/mac/a/r1", projectKey: "remote:github.com/acme/r1" }),
        makeProject({ hostId: "mac", projectId: "m2", rootPath: "/mac/a/r2", projectKey: "remote:github.com/acme/r2" }),
        makeProject({ hostId: "mac", projectId: "m3", rootPath: "/mac/a/r3", projectKey: "remote:github.com/acme/r3" }),
        makeProject({ hostId: "linux", projectId: "l_root", rootPath: "/linux/b", kind: "non_git" }),
        makeProject({ hostId: "linux", projectId: "l1", rootPath: "/linux/b/r1", projectKey: "remote:github.com/acme/r1" }),
        makeProject({ hostId: "linux", projectId: "l4", rootPath: "/linux/b/r4", projectKey: "remote:github.com/acme/r4" }),
        makeProject({ hostId: "linux", projectId: "l5", rootPath: "/linux/b/r5", projectKey: "remote:github.com/acme/r5" }),
      ],
    });

    expect(tree.collections).toHaveLength(2);
  });

  it("attaches remote-only sub-repos without a top-level umbrella directory", () => {
    const tree = buildProjectCollections({
      config: DEFAULT_COLLECTIONS_CONFIG,
      projects: [
        makeProject({ hostId: "mac", projectId: "m_root", rootPath: "/mac/suite", kind: "non_git" }),
        makeProject({
          hostId: "mac",
          projectId: "m_api",
          rootPath: "/mac/suite/api",
          projectKey: "remote:github.com/acme/api",
        }),
        makeProject({
          hostId: "remote",
          projectId: "r_api",
          rootPath: "/home/dev/api",
          projectKey: "remote:github.com/acme/api",
        }),
      ],
    });

    expect(tree.collections).toHaveLength(1);
    const col = tree.collections[0]!;
    expect(col.topLevelPlacements.map((p) => p.hostId)).toEqual(["mac"]);
    expect(col.subProjects).toHaveLength(1);
    expect(col.subProjects[0]!.placements.map((p) => p.hostId).sort()).toEqual(["mac", "remote"]);
    expect(tree.standaloneProjects).toHaveLength(0);
  });

  it("keeps local-only non-remote sub-repos scoped to their host", () => {
    const tree = buildProjectCollections({
      config: DEFAULT_COLLECTIONS_CONFIG,
      projects: [
        makeProject({ hostId: "mac", projectId: "m_root", rootPath: "/mac/suite", kind: "non_git" }),
        makeProject({
          hostId: "mac",
          projectId: "m_local",
          rootPath: "/mac/suite/notes",
          projectKey: "host:mac:/mac/suite/notes",
        }),
        makeProject({ hostId: "linux", projectId: "l_root", rootPath: "/linux/suite", kind: "non_git" }),
        makeProject({
          hostId: "linux",
          projectId: "l_local",
          rootPath: "/linux/suite/notes",
          projectKey: "host:linux:/linux/suite/notes",
        }),
      ],
    });

    expect(tree.collections).toHaveLength(2);
  });

  it("respects explicit collection overrides, exclusions, and excludedAutoRootKeys", () => {
    const config: CollectionsConfigValues = {
      ...DEFAULT_COLLECTIONS_CONFIG,
      collections: [
        {
          id: "col_custom",
          name: "Custom Suite",
          icon: "Rocket",
          color: "emerald",
          rootBindings: [{ hostId: "mac", projectId: "m_root" }],
          childRemoteKeys: [],
          extraProjectKeys: ["remote:github.com/acme/shared"],
          excludedProjectKeys: ["remote:github.com/acme/ignored"],
        },
      ],
      excludedAutoRootKeys: [projectBindingKey("mac", "m_unwanted_root")],
    };

    const tree = buildProjectCollections({
      config,
      projects: [
        makeProject({ hostId: "mac", projectId: "m_root", rootPath: "/mac/suite", kind: "non_git" }),
        makeProject({
          hostId: "mac",
          projectId: "m_api",
          rootPath: "/mac/suite/api",
          projectKey: "remote:github.com/acme/api",
        }),
        makeProject({
          hostId: "mac",
          projectId: "m_ignored",
          rootPath: "/mac/suite/ignored",
          projectKey: "remote:github.com/acme/ignored",
        }),
        makeProject({
          hostId: "mac",
          projectId: "m_shared",
          rootPath: "/other/shared",
          projectKey: "remote:github.com/acme/shared",
        }),
        makeProject({
          hostId: "mac",
          projectId: "m_unwanted_root",
          rootPath: "/unwanted",
          kind: "non_git",
        }),
        makeProject({
          hostId: "mac",
          projectId: "m_unwanted_child",
          rootPath: "/unwanted/demo",
          projectKey: "remote:github.com/acme/demo",
        }),
      ],
    });

    expect(tree.collections).toHaveLength(1);
    const col = tree.collections[0]!;
    expect(col.displayName).toBe("Custom Suite");
    expect(col.icon).toBe("Rocket");
    expect(col.subProjects.map((s) => s.displayName)).toEqual(["api", "shared"]);
    expect(tree.standaloneProjects.map((p) => p.displayName).sort()).toEqual([
      "demo",
      "ignored",
      "unwanted",
    ]);
  });

  it("demotes legacy multi-root bindings on the same host into separate sub-projects while keeping 1-per-host umbrellas as top-level", () => {
    const config: CollectionsConfigValues = {
      ...DEFAULT_COLLECTIONS_CONFIG,
      collections: [
        {
          id: "col_perfect",
          name: "PerfectChina",
          icon: "Layers",
          color: "rose",
          rootBindings: [
            { hostId: "mac", projectId: "pc_mac" },
            { hostId: "remote", projectId: "pc_remote" },
          ],
          childRemoteKeys: [],
          extraProjectKeys: [],
          excludedProjectKeys: [],
        },
        {
          id: "col_tools",
          name: "Tools",
          icon: "Rocket",
          color: "purple",
          rootBindings: [
            { hostId: "mac", projectId: "t_sdlc" },
            { hostId: "mac", projectId: "t_mesh" },
            { hostId: "mac", projectId: "t_design" },
            { hostId: "mac", projectId: "t_paseo" },
          ],
          childRemoteKeys: [],
          extraProjectKeys: [],
          excludedProjectKeys: [],
        },
      ],
    };

    const tree = buildProjectCollections({
      config,
      projects: [
        makeProject({ hostId: "mac", projectId: "pc_mac", rootPath: "/Users/yang/repos/PerfectChina", kind: "non_git" }),
        makeProject({ hostId: "remote", projectId: "pc_remote", rootPath: "/Users/deven/repos/PerfectChina", kind: "non_git" }),
        makeProject({ hostId: "mac", projectId: "t_sdlc", rootPath: "/Users/yang/repos/SDLC", projectKey: "remote:github.com/acme/sdlc" }),
        makeProject({ hostId: "mac", projectId: "t_mesh", rootPath: "/Users/yang/repos/agentmesh", projectKey: "remote:github.com/acme/agentmesh" }),
        makeProject({ hostId: "mac", projectId: "t_design", rootPath: "/Users/yang/repos/open-design", projectKey: "remote:github.com/acme/open-design" }),
        makeProject({ hostId: "mac", projectId: "t_paseo", rootPath: "/Users/yang/repos/Paseo", projectKey: "remote:github.com/getpaseo/paseo" }),
      ],
    });

    const perfect = tree.collections.find((c) => c.displayName === "PerfectChina");
    expect(perfect?.topLevelPlacements.map((p) => p.hostId).sort()).toEqual(["mac", "remote"]);
    expect(perfect?.subProjects).toHaveLength(0);

    const tools = tree.collections.find((c) => c.displayName === "Tools");
    expect(tools?.topLevelPlacements).toHaveLength(0);
    expect(tools?.subProjects.map((s) => s.displayName)).toEqual([
      "agentmesh",
      "open-design",
      "Paseo",
      "SDLC",
    ]);
  });

  it("absorbs child repos into an explicit collection when a parent directory is attached via extraProjectKeys", () => {
    const config: CollectionsConfigValues = {
      ...DEFAULT_COLLECTIONS_CONFIG,
      collections: [
        {
          id: "col_tools",
          name: "Tools",
          icon: "Rocket",
          color: "blue",
          rootBindings: [],
          childRemoteKeys: [],
          extraProjectKeys: [projectBindingKey("mac", "p_tools_dir")],
          excludedProjectKeys: [],
        },
      ],
    };

    const tree = buildProjectCollections({
      config,
      projects: [
        makeProject({
          hostId: "mac",
          projectId: "p_tools_dir",
          rootPath: "/Users/yang/repos/PaseoTools",
          kind: "non_git",
        }),
        makeProject({
          hostId: "mac",
          projectId: "p_agentmesh",
          rootPath: "/Users/yang/repos/PaseoTools/agentmesh",
          projectKey: "remote:github.com/acme/agentmesh",
        }),
      ],
    });

    // Must not spawn a second auto-detected PaseoTools collection.
    expect(tree.collections).toHaveLength(1);
    const tools = tree.collections[0]!;
    expect(tools.displayName).toBe("Tools");
    expect(tools.topLevelPlacements).toHaveLength(0);
    expect(tools.subProjects.map((s) => s.displayName)).toEqual([
      "agentmesh",
      "PaseoTools",
    ]);
    expect(tree.standaloneProjects).toHaveLength(0);
  });

  it("merges PerfectChina across hosts when all four Azure DevOps projectKeys match", () => {
    const tree = buildProjectCollections({
      config: DEFAULT_COLLECTIONS_CONFIG,
      projects: [
        makeProject({ hostId: "mac", hostLabel: "My MacBook Pro", projectId: "pc_mac", rootPath: "/Users/yang/repos/PerfectChina", kind: "non_git" }),
        makeProject({ hostId: "mac", hostLabel: "My MacBook Pro", projectId: "m_portal", rootPath: "/Users/yang/repos/PerfectChina/ai-portal", projectKey: "remote:dev.azure.com/SDC-South/Perfect China/_git/Perfect China" }),
        makeProject({ hostId: "mac", hostLabel: "My MacBook Pro", projectId: "m_slides", rootPath: "/Users/yang/repos/PerfectChina/ai-slides", projectKey: "remote:dev.azure.com/SDC-South/Internal/_git/ai-slides" }),
        makeProject({ hostId: "mac", hostLabel: "My MacBook Pro", projectId: "m_opc", rootPath: "/Users/yang/repos/PerfectChina/opc", projectKey: "remote:dev.azure.com/SDC-South/Internal/_git/OPC" }),
        makeProject({ hostId: "mac", hostLabel: "My MacBook Pro", projectId: "m_buddy", rootPath: "/Users/yang/repos/PerfectChina/perfect-buddy", projectKey: "remote:dev.azure.com/SDC-South/Perfect China/_git/PerfectBuddy" }),
        makeProject({ hostId: "mac-a", hostLabel: "mac-a", projectId: "pc_maca", rootPath: "/Users/deven.yang/repos/PerfectChina", kind: "non_git" }),
        makeProject({ hostId: "mac-a", hostLabel: "mac-a", projectId: "a_portal", rootPath: "/Users/deven.yang/repos/PerfectChina/ai-portal", projectKey: "remote:dev.azure.com/SDC-South/Perfect China/_git/Perfect China" }),
        makeProject({ hostId: "mac-a", hostLabel: "mac-a", projectId: "a_slides", rootPath: "/Users/deven.yang/repos/PerfectChina/ai-slides", projectKey: "remote:dev.azure.com/SDC-South/Internal/_git/ai-slides" }),
        makeProject({ hostId: "mac-a", hostLabel: "mac-a", projectId: "a_opc", rootPath: "/Users/deven.yang/repos/PerfectChina/opc", projectKey: "remote:dev.azure.com/SDC-South/Internal/_git/OPC" }),
        makeProject({ hostId: "mac-a", hostLabel: "mac-a", projectId: "a_buddy", rootPath: "/Users/deven.yang/repos/PerfectChina/perfect-buddy", projectKey: "remote:dev.azure.com/SDC-South/Perfect China/_git/PerfectBuddy" }),
      ],
    });

    expect(tree.collections).toHaveLength(1);
    const col = tree.collections[0]!;
    expect(col.displayName).toBe("PerfectChina");
    expect(col.topLevelPlacements.map((p) => p.hostId).sort()).toEqual(["mac", "mac-a"]);
    expect(col.subProjects).toHaveLength(4);
  });

  it("normalizes non-GitHub remote keys case-insensitively across hosts and explicit rules", () => {
    expect(extractRemoteKey("remote:dev.azure.com/SDC-South/Internal/_git/OPC")).toBe(
      "remote:dev.azure.com/sdc-south/internal/_git/opc",
    );
    expect(extractRemoteKey("host:mac:/Users/yang/repos/PerfectChina")).toBeNull();

    const tree = buildProjectCollections({
      config: {
        ...DEFAULT_COLLECTIONS_CONFIG,
        collections: [
          {
            id: "col_pc",
            name: "PerfectChina",
            icon: "Layers",
            color: "rose",
            rootBindings: [{ hostId: "mac", projectId: "pc_mac" }],
            childRemoteKeys: ["remote:dev.azure.com/SDC-South/Internal/_git/OPC"],
            extraProjectKeys: [],
            excludedProjectKeys: ["remote:dev.azure.com/SDC-South/Internal/_git/IGNORED"],
          },
        ],
      },
      projects: [
        makeProject({ hostId: "mac", hostLabel: "My MacBook Pro", projectId: "pc_mac", rootPath: "/Users/yang/repos/PerfectChina", kind: "non_git" }),
        makeProject({ hostId: "mac", hostLabel: "My MacBook Pro", projectId: "m_opc", rootPath: "/Users/yang/repos/PerfectChina/opc", projectKey: "remote:dev.azure.com/SDC-South/Internal/_git/OPC" }),
        makeProject({ hostId: "mac", hostLabel: "My MacBook Pro", projectId: "m_ignored", rootPath: "/Users/yang/repos/PerfectChina/ignored", projectKey: "remote:dev.azure.com/sdc-south/internal/_git/ignored" }),
        makeProject({ hostId: "mac-a", hostLabel: "mac-a", projectId: "pc_maca", rootPath: "/Users/deven.yang/repos/PerfectChina", kind: "non_git" }),
        makeProject({ hostId: "mac-a", hostLabel: "mac-a", projectId: "a_opc", rootPath: "/Users/deven.yang/repos/PerfectChina/opc", projectKey: "remote:dev.azure.com/sdc-south/internal/_git/opc" }),
      ],
    });

    expect(tree.collections).toHaveLength(1);
    const col = tree.collections[0]!;
    expect(col.topLevelPlacements.map((p) => p.hostId).sort()).toEqual(["mac", "mac-a"]);
    expect(col.subProjects).toHaveLength(1);
    expect(col.subProjects[0]!.placements).toHaveLength(2);
    expect(col.subProjects[0]!.remoteKey).toBe("remote:dev.azure.com/sdc-south/internal/_git/opc");
  });
});

describe("buildCollectionDisplayLabels", () => {
  it("appends host label only when multiple collections share the same name", () => {
    const tree = buildProjectCollections({
      config: DEFAULT_COLLECTIONS_CONFIG,
      projects: [
        makeProject({ hostId: "mac", hostLabel: "My MacBook Pro", projectId: "pc_mac", rootPath: "/mac/PerfectChina", kind: "non_git" }),
        makeProject({ hostId: "mac", hostLabel: "My MacBook Pro", projectId: "m_local", rootPath: "/mac/PerfectChina/notes", projectKey: null }),
        makeProject({ hostId: "mac-a", hostLabel: "mac-a", projectId: "pc_maca", rootPath: "/maca/PerfectChina", kind: "non_git" }),
        makeProject({ hostId: "mac-a", hostLabel: "mac-a", projectId: "a_local", rootPath: "/maca/PerfectChina/notes", projectKey: null }),
        makeProject({ hostId: "mac", hostLabel: "My MacBook Pro", projectId: "tools", rootPath: "/mac/PaseoTools", kind: "non_git" }),
        makeProject({ hostId: "mac", hostLabel: "My MacBook Pro", projectId: "t_sub", rootPath: "/mac/PaseoTools/agentmesh", projectKey: "remote:github.com/acme/agentmesh" }),
      ],
    });

    const labels = buildCollectionDisplayLabels(tree.collections);
    const tools = tree.collections.find((c) => c.displayName === "PaseoTools")!;
    const macPc = tree.collections.find((c) => c.displayName === "PerfectChina" && c.topLevelPlacements[0]?.hostId === "mac")!;
    const macaPc = tree.collections.find((c) => c.displayName === "PerfectChina" && c.topLevelPlacements[0]?.hostId === "mac-a")!;

    expect(labels.get(tools.id)).toBe("PaseoTools");
    expect(labels.get(macPc.id)).toBe("PerfectChina · My MacBook Pro");
    expect(labels.get(macaPc.id)).toBe("PerfectChina · mac-a");
  });
});
