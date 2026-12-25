import type { CollectionConfigEntry, CollectionsConfigValues } from "./settings";

export type WorkspaceStatusIndicator =
  | "needs_input"
  | "failed"
  | "running"
  | "waiting"
  | "attention"
  | "done";

export type ProjectKind = "git" | "non_git" | "directory";

export interface HostProjectRecord {
  hostId: string;
  hostLabel: string;
  projectId: string;
  displayName: string;
  rootPath: string;
  kind: ProjectKind;
  projectKey: string | null;
  isHostOnline: boolean;
}

export interface LogicalSubProject {
  id: string;
  displayName: string;
  remoteKey: string | null;
  placements: HostProjectRecord[];
}

export interface LogicalCollection {
  id: string;
  configId: string | null;
  isExplicit: boolean;
  displayName: string;
  icon: string;
  color: string | null;
  topLevelPlacements: HostProjectRecord[];
  subProjects: LogicalSubProject[];
  childRemoteKeys: string[];
}

export interface LogicalStandaloneProject {
  id: string;
  displayName: string;
  remoteKey: string | null;
  placements: HostProjectRecord[];
}

export interface AggregatedSidebarTree {
  collections: LogicalCollection[];
  standaloneProjects: LogicalStandaloneProject[];
}

const INDICATOR_PRIORITY: Record<WorkspaceStatusIndicator, number> = {
  needs_input: 6,
  failed: 5,
  running: 4,
  waiting: 3,
  attention: 2,
  done: 1,
};

export function projectBindingKey(hostId: string, projectId: string): string {
  return JSON.stringify([hostId, projectId]);
}

export function normalizePathForContainment(rawPath: string): string {
  let normalized = rawPath.trim().replaceAll("\\", "/");
  if (!normalized) return "";

  // Collapse repeated slashes except leading UNC prefix (//server/share).
  const isUnc = normalized.startsWith("//") && !normalized.startsWith("///");
  normalized = normalized.replace(/\/+/g, "/");
  if (isUnc && !normalized.startsWith("//")) {
    normalized = `/${normalized}`;
  }

  // Lowercase Windows drive letter.
  if (/^[A-Za-z]:\//.test(normalized) || /^[A-Za-z]:$/.test(normalized)) {
    normalized = `${normalized[0]!.toLowerCase()}${normalized.slice(1)}`;
    if (normalized.length === 2) return `${normalized}/`;
    if (normalized.length === 3) return normalized;
    return normalized.replace(/\/+$/, "");
  }

  if (normalized === "/") return "/";
  return normalized.replace(/\/+$/, "");
}

export function isStrictParentPath(parentPath: string, childPath: string): boolean {
  const parent = normalizePathForContainment(parentPath);
  const child = normalizePathForContainment(childPath);
  if (!parent || !child || parent === child) return false;
  if (parent === "/") return child.startsWith("/") && child.length > 1;
  if (parent.endsWith("/")) return child.startsWith(parent) && child.length > parent.length;
  return child.startsWith(`${parent}/`);
}

export function extractRemoteKey(projectKey: string | null | undefined): string | null {
  if (!projectKey) return null;
  const trimmed = projectKey.trim();
  return trimmed.startsWith("remote:") ? trimmed : null;
}

export function aggregateIndicator(
  indicators: readonly (WorkspaceStatusIndicator | null | undefined)[],
): WorkspaceStatusIndicator | null {
  let best: WorkspaceStatusIndicator | null = null;
  let bestScore = 0;
  for (const indicator of indicators) {
    if (!indicator) continue;
    const score = INDICATOR_PRIORITY[indicator] ?? 0;
    if (score > bestScore) {
      best = indicator;
      bestScore = score;
    }
  }
  return best;
}

function compareText(left: string, right: string): number {
  return left.localeCompare(right, undefined, { sensitivity: "base" }) || left.localeCompare(right);
}

function comparePlacements(left: HostProjectRecord, right: HostProjectRecord): number {
  return (
    compareText(left.hostLabel, right.hostLabel) ||
    compareText(left.hostId, right.hostId) ||
    compareText(left.projectId, right.projectId)
  );
}

function remoteOverlapRatio(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let overlap = 0;
  for (const key of a) {
    if (b.has(key)) overlap += 1;
  }
  if (overlap === 0) return 0;
  return overlap / Math.min(a.size, b.size);
}

function isExcludedByEntry(project: HostProjectRecord, excludedKeys: ReadonlySet<string>): boolean {
  if (excludedKeys.size === 0) return false;
  const binding = projectBindingKey(project.hostId, project.projectId);
  if (excludedKeys.has(binding)) return true;
  if (project.projectKey && excludedKeys.has(project.projectKey)) return true;
  const remoteKey = extractRemoteKey(project.projectKey);
  return remoteKey !== null && excludedKeys.has(remoteKey);
}

function matchesAnyKey(project: HostProjectRecord, keys: ReadonlySet<string>): boolean {
  if (keys.size === 0) return false;
  const binding = projectBindingKey(project.hostId, project.projectId);
  if (keys.has(binding)) return true;
  if (project.projectKey && keys.has(project.projectKey)) return true;
  const remoteKey = extractRemoteKey(project.projectKey);
  return remoteKey !== null && keys.has(remoteKey);
}

function mergeProjectsByFingerprint(projects: readonly HostProjectRecord[]): LogicalSubProject[] {
  const groups = new Map<string, { remoteKey: string | null; placements: HostProjectRecord[] }>();
  const seenPlacementKeys = new Set<string>();

  for (const project of projects) {
    const pKey = projectBindingKey(project.hostId, project.projectId);
    if (seenPlacementKeys.has(pKey)) continue;
    seenPlacementKeys.add(pKey);

    const remoteKey = extractRemoteKey(project.projectKey);
    const groupId = remoteKey ?? `local:${project.hostId}:${project.projectId}`;
    let group = groups.get(groupId);
    if (!group) {
      group = { remoteKey, placements: [] };
      groups.set(groupId, group);
    }
    group.placements.push(project);
  }

  return Array.from(groups.entries(), ([id, group]) => {
    const placements = [...group.placements].sort(comparePlacements);
    return {
      id,
      displayName: placements[0]?.displayName ?? id,
      remoteKey: group.remoteKey,
      placements,
    };
  }).sort(
    (left, right) => compareText(left.displayName, right.displayName) || compareText(left.id, right.id),
  );
}

interface HostUmbrella {
  parent: HostProjectRecord;
  parentBindingKey: string;
  children: HostProjectRecord[];
  childRemoteSet: Set<string>;
}

interface CollectionDraft {
  id: string;
  configId: string | null;
  isExplicit: boolean;
  displayName: string;
  icon: string;
  color: string | null;
  config: CollectionConfigEntry | null;
  topLevelPlacements: HostProjectRecord[];
  memberProjects: HostProjectRecord[];
  childRemoteKeys: Set<string>;
  excludedKeys: Set<string>;
  hostIds: Set<string>;
}

export function buildProjectCollections(input: {
  projects: readonly HostProjectRecord[];
  config: CollectionsConfigValues;
}): AggregatedSidebarTree {
  const { projects, config } = input;
  const excludedAutoRootKeys = new Set(config.excludedAutoRootKeys);

  // Index explicit root bindings for Pass 1 so empty explicit umbrella roots still form umbrellas.
  const explicitRootBindingKeys = new Set<string>();
  for (const entry of config.collections) {
    for (const binding of entry.rootBindings) {
      explicitRootBindingKeys.add(projectBindingKey(binding.hostId, binding.projectId));
    }
  }

  // Pass 1: Host-local umbrella detection using deepest strict ancestor path.
  const projectsByHost = new Map<string, HostProjectRecord[]>();
  for (const project of projects) {
    const list = projectsByHost.get(project.hostId);
    if (list) {
      list.push(project);
    } else {
      projectsByHost.set(project.hostId, [project]);
    }
  }

  const umbrellas: HostUmbrella[] = [];
  const umbrellaRootKeys = new Set<string>();
  const umbrellaChildKeys = new Set<string>();

  for (const hostProjects of projectsByHost.values()) {
    const childrenByParentKey = new Map<string, HostProjectRecord[]>();
    const byBindingKey = new Map<string, HostProjectRecord>();
    for (const project of hostProjects) {
      byBindingKey.set(projectBindingKey(project.hostId, project.projectId), project);
    }

    const rawParentByChild = new Map<string, HostProjectRecord>();
    for (const candidate of hostProjects) {
      const candidateKey = projectBindingKey(candidate.hostId, candidate.projectId);
      let deepestParent: HostProjectRecord | null = null;
      let deepestLength = -1;

      for (const potentialParent of hostProjects) {
        if (potentialParent === candidate) continue;
        const parentKey = projectBindingKey(potentialParent.hostId, potentialParent.projectId);
        const isExplicitRoot = explicitRootBindingKeys.has(parentKey);
        if (!isExplicitRoot && excludedAutoRootKeys.has(parentKey)) continue;
        if (
          !isExplicitRoot &&
          potentialParent.projectKey &&
          excludedAutoRootKeys.has(potentialParent.projectKey)
        ) {
          continue;
        }
        if (!isStrictParentPath(potentialParent.rootPath, candidate.rootPath)) continue;

        const normalizedLength = normalizePathForContainment(potentialParent.rootPath).length;
        if (normalizedLength > deepestLength) {
          deepestLength = normalizedLength;
          deepestParent = potentialParent;
        }
      }

      if (deepestParent) {
        rawParentByChild.set(candidateKey, deepestParent);
      }
    }

    // Do not list an umbrella root as a leaf child of an enclosing directory (e.g. /repos vs /repos/suite).
    const detectedParentKeys = new Set<string>();
    for (const parent of rawParentByChild.values()) {
      detectedParentKeys.add(projectBindingKey(parent.hostId, parent.projectId));
    }
    const hostParentKeys = new Set<string>(detectedParentKeys);
    for (const bindingKey of byBindingKey.keys()) {
      if (explicitRootBindingKeys.has(bindingKey)) {
        hostParentKeys.add(bindingKey);
      }
    }

    for (const candidate of hostProjects) {
      const candidateKey = projectBindingKey(candidate.hostId, candidate.projectId);
      if (hostParentKeys.has(candidateKey)) continue;
      const deepestParent = rawParentByChild.get(candidateKey);
      if (!deepestParent) continue;
      const parentKey = projectBindingKey(deepestParent.hostId, deepestParent.projectId);
      const bucket = childrenByParentKey.get(parentKey);
      if (bucket) {
        bucket.push(candidate);
      } else {
        childrenByParentKey.set(parentKey, [candidate]);
      }
      umbrellaChildKeys.add(candidateKey);
    }

    for (const parentKey of hostParentKeys) {
      const parent = byBindingKey.get(parentKey);
      if (!parent) continue;
      const children = childrenByParentKey.get(parentKey) ?? [];
      if (children.length === 0 && !explicitRootBindingKeys.has(parentKey)) continue;
      const childRemoteSet = new Set<string>();
      for (const child of children) {
        const remote = extractRemoteKey(child.projectKey);
        if (remote) childRemoteSet.add(remote);
      }
      umbrellaRootKeys.add(parentKey);
      umbrellas.push({
        parent,
        parentBindingKey: parentKey,
        children,
        childRemoteSet,
      });
    }
  }

  umbrellas.sort(
    (left, right) =>
      compareText(left.parent.displayName, right.parent.displayName) ||
      compareText(left.parent.hostId, right.parent.hostId) ||
      compareText(left.parent.projectId, right.parent.projectId),
  );

  // Pass 2: Explicit collections from host config.
  const collectionDrafts: CollectionDraft[] = [];
  const consumedUmbrellaKeys = new Set<string>();
  const explicitlyAssignedProjectKeys = new Set<string>();
  const umbrellaByParentKey = new Map<string, HostUmbrella>();
  for (const umbrella of umbrellas) {
    umbrellaByParentKey.set(umbrella.parentBindingKey, umbrella);
  }

  function attachUmbrella(draft: CollectionDraft, umbrella: HostUmbrella): void {
    draft.topLevelPlacements.push(umbrella.parent);
    draft.hostIds.add(umbrella.parent.hostId);
    consumedUmbrellaKeys.add(umbrella.parentBindingKey);
    explicitlyAssignedProjectKeys.add(umbrella.parentBindingKey);

    for (const child of umbrella.children) {
      const remote = extractRemoteKey(child.projectKey);
      if (remote) draft.childRemoteKeys.add(remote);
      if (isExcludedByEntry(child, draft.excludedKeys)) {
        continue;
      }
      draft.memberProjects.push(child);
      explicitlyAssignedProjectKeys.add(projectBindingKey(child.hostId, child.projectId));
    }
  }

  function attachUmbrellaAsMember(draft: CollectionDraft, umbrella: HostUmbrella): void {
    draft.hostIds.add(umbrella.parent.hostId);
    consumedUmbrellaKeys.add(umbrella.parentBindingKey);
    explicitlyAssignedProjectKeys.add(umbrella.parentBindingKey);

    const parentRemote = extractRemoteKey(umbrella.parent.projectKey);
    if (parentRemote) draft.childRemoteKeys.add(parentRemote);
    if (!isExcludedByEntry(umbrella.parent, draft.excludedKeys)) {
      draft.memberProjects.push(umbrella.parent);
    }

    for (const child of umbrella.children) {
      const remote = extractRemoteKey(child.projectKey);
      if (remote) draft.childRemoteKeys.add(remote);
      if (isExcludedByEntry(child, draft.excludedKeys)) {
        continue;
      }
      draft.memberProjects.push(child);
      explicitlyAssignedProjectKeys.add(projectBindingKey(child.hostId, child.projectId));
    }
  }

  for (const entry of config.collections) {
    const bindingSet = new Set(
      entry.rootBindings.map((b) => projectBindingKey(b.hostId, b.projectId)),
    );
    const configuredRemotes = new Set(
      entry.childRemoteKeys.map((k) => k.trim()).filter((k) => k.startsWith("remote:")),
    );
    const draft: CollectionDraft = {
      id: entry.id,
      configId: entry.id,
      isExplicit: true,
      displayName: entry.name,
      icon: entry.icon || "FolderKanban",
      color: entry.color ?? null,
      config: entry,
      topLevelPlacements: [],
      memberProjects: [],
      childRemoteKeys: new Set(configuredRemotes),
      excludedKeys: new Set(entry.excludedProjectKeys),
      hostIds: new Set(),
    };

    // Match explicit root bindings first. When a single host binds >1 project
    // (e.g. a legacy multi-project collection), render them as separate sub-projects
    // instead of flattening their workspaces under one Top-level section.
    const matchedRootUmbrellas: HostUmbrella[] = [];
    for (const umbrella of umbrellas) {
      if (consumedUmbrellaKeys.has(umbrella.parentBindingKey)) continue;
      if (bindingSet.has(umbrella.parentBindingKey)) {
        matchedRootUmbrellas.push(umbrella);
      }
    }
    const rootCountByHost = new Map<string, number>();
    for (const umbrella of matchedRootUmbrellas) {
      rootCountByHost.set(
        umbrella.parent.hostId,
        (rootCountByHost.get(umbrella.parent.hostId) ?? 0) + 1,
      );
    }
    for (const umbrella of matchedRootUmbrellas) {
      if ((rootCountByHost.get(umbrella.parent.hostId) ?? 0) > 1) {
        attachUmbrellaAsMember(draft, umbrella);
      } else {
        attachUmbrella(draft, umbrella);
      }
    }

    // Match remaining umbrellas from other hosts by child remote fingerprint overlap.
    for (const umbrella of umbrellas) {
      if (consumedUmbrellaKeys.has(umbrella.parentBindingKey)) continue;
      if (draft.hostIds.has(umbrella.parent.hostId)) continue;
      if (remoteOverlapRatio(umbrella.childRemoteSet, draft.childRemoteKeys) >= 0.5) {
        attachUmbrella(draft, umbrella);
      }
    }

    // Attach explicit extra projects.
    const extraKeys = new Set(entry.extraProjectKeys);
    if (extraKeys.size > 0) {
      const topLevelKeys = new Set(
        draft.topLevelPlacements.map((p) => projectBindingKey(p.hostId, p.projectId)),
      );
      for (const project of projects) {
        const pKey = projectBindingKey(project.hostId, project.projectId);
        if (topLevelKeys.has(pKey)) continue;
        if (isExcludedByEntry(project, draft.excludedKeys)) continue;
        if (!matchesAnyKey(project, extraKeys)) continue;
        const matchedUmbrella = umbrellaByParentKey.get(pKey);
        if (matchedUmbrella && !consumedUmbrellaKeys.has(pKey)) {
          // Consume the host-local umbrella as a member so its child repos stay inside
          // this collection instead of spawning a duplicate auto-detected collection.
          attachUmbrellaAsMember(draft, matchedUmbrella);
          continue;
        }
        draft.memberProjects.push(project);
        const remote = extractRemoteKey(project.projectKey);
        if (remote) draft.childRemoteKeys.add(remote);
        explicitlyAssignedProjectKeys.add(pKey);
      }
    }

    collectionDrafts.push(draft);
  }

  // Pass 3: Auto cross-machine clustering of remaining host-local umbrellas.
  const autoClusters: CollectionDraft[] = [];
  for (const umbrella of umbrellas) {
    if (consumedUmbrellaKeys.has(umbrella.parentBindingKey)) continue;

    let matchedCluster: CollectionDraft | null = null;
    if (umbrella.childRemoteSet.size > 0) {
      for (const cluster of autoClusters) {
        if (cluster.hostIds.has(umbrella.parent.hostId)) continue;
        if (remoteOverlapRatio(umbrella.childRemoteSet, cluster.childRemoteKeys) >= 0.5) {
          matchedCluster = cluster;
          break;
        }
      }
    }

    if (matchedCluster) {
      attachUmbrella(matchedCluster, umbrella);
    } else {
      const draft: CollectionDraft = {
        id: `pending:${umbrella.parentBindingKey}`,
        configId: null,
        isExplicit: false,
        displayName: umbrella.parent.displayName,
        icon: "FolderKanban",
        color: null,
        config: null,
        topLevelPlacements: [],
        memberProjects: [],
        childRemoteKeys: new Set(),
        excludedKeys: new Set(),
        hostIds: new Set(),
      };
      attachUmbrella(draft, umbrella);
      autoClusters.push(draft);
    }
  }

  for (const cluster of autoClusters) {
    const sortedRemotes = Array.from(cluster.childRemoteKeys).sort();
    if (sortedRemotes.length > 0) {
      cluster.id = `auto:${sortedRemotes.join("|")}`;
    } else {
      const firstRoot = cluster.topLevelPlacements[0];
      cluster.id = firstRoot
        ? `local:${firstRoot.hostId}:${firstRoot.projectId}`
        : cluster.id;
    }
    collectionDrafts.push(cluster);
  }

  // Pass 4: Attach unassigned remote-only sub-repos to matching logical collections.
  const attachedByRemoteKeys = new Set<string>();
  for (const project of projects) {
    const pKey = projectBindingKey(project.hostId, project.projectId);
    if (umbrellaRootKeys.has(pKey) || umbrellaChildKeys.has(pKey)) continue;
    if (explicitlyAssignedProjectKeys.has(pKey)) continue;

    const remoteKey = extractRemoteKey(project.projectKey);
    if (!remoteKey) continue;

    for (const draft of collectionDrafts) {
      if (!draft.childRemoteKeys.has(remoteKey)) continue;
      if (isExcludedByEntry(project, draft.excludedKeys)) continue;
      draft.memberProjects.push(project);
      attachedByRemoteKeys.add(pKey);
    }
  }

  // Pass 5: Build final logical collections & standalone projects.
  const assignedKeys = new Set<string>([
    ...explicitlyAssignedProjectKeys,
    ...attachedByRemoteKeys,
  ]);

  const collections: LogicalCollection[] = collectionDrafts.map((draft) => ({
    id: draft.id,
    configId: draft.configId,
    isExplicit: draft.isExplicit,
    displayName: draft.displayName,
    icon: draft.icon,
    color: draft.color,
    topLevelPlacements: [...draft.topLevelPlacements].sort(comparePlacements),
    subProjects: mergeProjectsByFingerprint(draft.memberProjects),
    childRemoteKeys: Array.from(draft.childRemoteKeys).sort(),
  }));

  const remainingProjects = projects.filter(
    (project) => !assignedKeys.has(projectBindingKey(project.hostId, project.projectId)),
  );
  const standaloneProjects = mergeProjectsByFingerprint(remainingProjects);

  return { collections, standaloneProjects };
}
