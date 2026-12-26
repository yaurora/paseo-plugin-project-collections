import { useCallback, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  useTranslation,
  type PluginHostSummary,
  type PluginSidebarViewProps,
  type ProjectRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import {
  isStrictParentPath,
  normalizePathForContainment,
  projectBindingKey,
  type HostProjectRecord,
  type LogicalCollection,
  type LogicalSubProject,
} from "../shared/aggregate";
import { buildNormalizedPathSet } from "../shared/directory-tree";
import type { WorkspaceSortMode } from "../shared/settings";
import { resolveCollectionColor } from "./colors";
import { DiscoveredDirList, type DiscoveredDirTarget } from "./discovered-dirs";
import { messages } from "./messages";
import {
  ProjectBranch,
  TopLevelGroup,
  type ProjectContextMenuTarget,
} from "./project-branch";
import { GroupStatusDot } from "./status-dot";
import { pickScanPlacement, type SubReposCache } from "./use-sub-repos";
import { webContextMenuProps, type ContextMenuPosition } from "./web";
import type { WorkspaceMenuSnapshot } from "./workspace-row";

function placementEnclosingLength(
  candidate: LogicalSubProject,
  potentialParent: LogicalSubProject,
): number {
  let bestLen = -1;
  for (const cp of candidate.placements) {
    for (const pp of potentialParent.placements) {
      if (cp.hostId !== pp.hostId) continue;
      if (!isStrictParentPath(pp.rootPath, cp.rootPath)) continue;
      const len = normalizePathForContainment(pp.rootPath).length;
      if (len > bestLen) bestLen = len;
    }
  }
  return bestLen;
}

function findDeepestParentSubProject(
  candidate: LogicalSubProject,
  subs: readonly LogicalSubProject[],
): LogicalSubProject | null {
  let bestParent: LogicalSubProject | null = null;
  let bestLen = -1;
  for (const potentialParent of subs) {
    if (potentialParent.id === candidate.id) continue;
    const len = placementEnclosingLength(candidate, potentialParent);
    if (len > bestLen) {
      bestLen = len;
      bestParent = potentialParent;
    }
  }
  return bestParent;
}

function groupSubProjectsByHierarchy(
  subs: readonly LogicalSubProject[],
  hasUmbrellaRoot: boolean,
): {
  primarySubProjects: LogicalSubProject[];
  foldedTopLevelPlacements: HostProjectRecord[];
  nestedByParentId: Map<string, LogicalSubProject[]>;
} {
  const nested = new Map<string, LogicalSubProject[]>();
  const childIds = new Set<string>();

  for (const candidate of subs) {
    const bestParent = findDeepestParentSubProject(candidate, subs);
    if (!bestParent) continue;
    childIds.add(candidate.id);
    const bucket = nested.get(bestParent.id);
    if (bucket) bucket.push(candidate);
    else nested.set(bestParent.id, [candidate]);
  }

  const primary: LogicalSubProject[] = [];
  const foldedPlacements: HostProjectRecord[] = [];
  for (const sub of subs) {
    if (childIds.has(sub.id)) continue;
    const isGit = sub.placements.some((p) => p.kind === "git");
    const hasNested = (nested.get(sub.id)?.length ?? 0) > 0;
    if (!isGit && !hasNested && hasUmbrellaRoot) {
      foldedPlacements.push(...sub.placements);
    } else {
      primary.push(sub);
    }
  }

  return {
    primarySubProjects: primary,
    foldedTopLevelPlacements: foldedPlacements,
    nestedByParentId: nested,
  };
}

function resolveRootScanErrorHostId(
  scanPlacement: HostProjectRecord | null,
  scanCache: SubReposCache,
): string | null {
  if (!scanPlacement?.isHostOnline) return null;
  const status = scanCache.getScan(scanPlacement.hostId, scanPlacement.rootPath)?.status;
  return status === "error" ? scanPlacement.hostId : null;
}

export function CollectionSection({
  collection,
  displayLabel,
  projectRefsByKey,
  hostsById,
  activeHostId,
  view,
  collapsed,
  topLevelCollapsed,
  collapsedSubProjects,
  expandedDiscoveredDirs,
  collapsedDiscoveredDirs,
  scanCache,
  workspaceSort,
  showBackground,
  showEmptyProjects,
  showEmptyTopLevel,
  showHostBadge,
  searchQuery,
  onToggleCollection,
  onToggleTopLevel,
  onToggleSubProject,
  onToggleDiscoveredDir,
  onCreateInCollection,
  onCreateFromPlacements,
  onCreateAtDiscoveredDir,
  onEditCollection,
  onOpenCollectionContextMenu,
  onOpenProjectContextMenu,
  onOpenDiscoveredContextMenu,
  onOpenWorkspaceContextMenu,
}: {
  collection: LogicalCollection;
  displayLabel?: string;
  projectRefsByKey: ReadonlyMap<string, ProjectRef>;
  hostsById: ReadonlyMap<string, PluginHostSummary>;
  activeHostId: string | null;
  view: PluginSidebarViewProps;
  collapsed: boolean;
  topLevelCollapsed: boolean;
  collapsedSubProjects: ReadonlySet<string>;
  expandedDiscoveredDirs: ReadonlySet<string>;
  collapsedDiscoveredDirs: ReadonlySet<string>;
  scanCache: SubReposCache;
  workspaceSort: WorkspaceSortMode;
  showBackground: boolean;
  showEmptyProjects: boolean;
  showEmptyTopLevel: boolean;
  showHostBadge: boolean;
  searchQuery: string;
  onToggleCollection(collectionId: string): void;
  onToggleTopLevel(collectionId: string): void;
  onToggleSubProject(subProjectId: string): void;
  onToggleDiscoveredDir(dirPath: string, currentlyExpanded: boolean): void;
  onCreateInCollection(collection: LogicalCollection): void;
  onCreateFromPlacements(placements: readonly HostProjectRecord[], label: string): void;
  onCreateAtDiscoveredDir(target: DiscoveredDirTarget): void;
  onEditCollection(collection: LogicalCollection): void;
  onOpenCollectionContextMenu(
    collection: LogicalCollection,
    anchor: ContextMenuPosition | null,
  ): void;
  onOpenProjectContextMenu(
    target: ProjectContextMenuTarget,
    anchor: ContextMenuPosition | null,
  ): void;
  onOpenDiscoveredContextMenu(
    target: DiscoveredDirTarget,
    anchor: ContextMenuPosition | null,
  ): void;
  onOpenWorkspaceContextMenu(
    ref: WorkspaceRef,
    snapshot: WorkspaceMenuSnapshot,
    anchor: ContextMenuPosition | null,
  ): void;
}) {
  const { t } = useTranslation(messages);
  const allProjectKeys = useMemo(() => {
    const set = new Set<string>();
    for (const p of collection.topLevelPlacements) {
      set.add(projectBindingKey(p.hostId, p.projectId));
    }
    for (const sub of collection.subProjects) {
      for (const p of sub.placements) {
        set.add(projectBindingKey(p.hostId, p.projectId));
      }
    }
    return set;
  }, [collection.subProjects, collection.topLevelPlacements]);

  const hostCount = useMemo(() => {
    const ids = new Set<string>();
    for (const p of collection.topLevelPlacements) ids.add(p.hostId);
    for (const sub of collection.subProjects) {
      for (const p of sub.placements) ids.add(p.hostId);
    }
    return ids.size;
  }, [collection.subProjects, collection.topLevelPlacements]);

  const iconColor = useMemo(
    () => resolveCollectionColor(collection.color, view.theme.colors.foreground),
    [collection.color, view.theme.colors.foreground],
  );

  const handleToggle = useCallback(
    () => onToggleCollection(collection.id),
    [collection.id, onToggleCollection],
  );
  const handleCreate = useCallback(
    () => onCreateInCollection(collection),
    [collection, onCreateInCollection],
  );
  const handleEdit = useCallback(
    () => onEditCollection(collection),
    [collection, onEditCollection],
  );
  const handleLongPress = useCallback(() => {
    onOpenCollectionContextMenu(collection, null);
  }, [collection, onOpenCollectionContextMenu]);
  const contextMenuProps = useMemo(
    () =>
      webContextMenuProps((pos) => {
        onOpenCollectionContextMenu(collection, pos);
      }),
    [collection, onOpenCollectionContextMenu],
  );

  const headerStyle = useMemo(
    () => [
      styles.headerRow,
      {
        minHeight: view.layout.compact ? 38 : 30,
      },
    ],
    [view.layout.compact],
  );
  const titleStyle = useMemo(
    () => ({
      color: view.theme.colors.foreground,
      fontSize: view.theme.fontSize?.sm ?? 12,
      lineHeight: 16,
      fontWeight: "600" as const,
      flexShrink: 1,
    }),
    [view.theme.colors.foreground, view.theme.fontSize?.sm],
  );
  const countStyle = useMemo(
    () => ({
      color: view.theme.colors.foregroundMuted,
      fontSize: (view.theme.fontSize?.sm ?? 12) - 1,
    }),
    [view.theme.colors.foregroundMuted, view.theme.fontSize?.sm],
  );

  const scanPlacement = useMemo(
    () => pickScanPlacement(collection.topLevelPlacements, activeHostId, scanCache),
    [activeHostId, collection.topLevelPlacements, scanCache],
  );
  const rootScanErrorHostId = resolveRootScanErrorHostId(scanPlacement, scanCache);
  const registeredPaths = useMemo(
    () =>
      buildNormalizedPathSet([
        ...collection.topLevelPlacements.map((p) => p.rootPath),
        ...collection.subProjects.flatMap((sub) => sub.placements.map((p) => p.rootPath)),
      ]),
    [collection.subProjects, collection.topLevelPlacements],
  );
  const registeredRemotes = useMemo(
    () => new Set(collection.childRemoteKeys),
    [collection.childRemoteKeys],
  );

  // Nest child sub-projects under their enclosing parent sub-project inside the collection
  // (e.g. PaseoTools -> agentmesh) instead of listing them as flat siblings.
  // Plain non-git leaf subdirectories inside an umbrella collection (e.g. docs/)
  // are not shown as peer projects; any existing workspaces fold into Top-level.
  const { primarySubProjects, foldedTopLevelPlacements, nestedByParentId } = useMemo(
    () => groupSubProjectsByHierarchy(collection.subProjects, collection.topLevelPlacements.length > 0),
    [collection.subProjects, collection.topLevelPlacements.length],
  );

  const hasSearch = searchQuery.trim().length > 0;
  const subQuery = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q && collection.displayName.toLowerCase().includes(q)) return "";
    return searchQuery;
  }, [collection.displayName, searchQuery]);

  return (
    <View style={styles.container}>
      <View style={headerStyle} {...contextMenuProps}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            collapsed
              ? t("sidebar.expandCollectionA11y", { name: collection.displayName })
              : t("sidebar.collapseCollectionA11y", { name: collection.displayName })
          }
          onPress={handleToggle}
          onLongPress={handleLongPress}
          style={styles.headerPressable}
        >
          <Icon
            name={collapsed ? "ChevronRight" : "ChevronDown"}
            size={13}
            color={view.theme.colors.foregroundMuted}
          />
          <Icon name={collection.icon || "FolderKanban"} size={14} color={iconColor} />
          <Text numberOfLines={1} style={titleStyle}>
            {displayLabel ?? collection.displayName}
          </Text>
          {hostCount > 1 ? <Text style={countStyle}>· {hostCount}h</Text> : null}
          {collapsed ? (
            <GroupStatusDot
              projectKeys={allProjectKeys}
              showBackground={showBackground}
              theme={view.theme}
            />
          ) : null}
        </Pressable>
        <View style={styles.trailingActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.editCollectionA11y", { name: collection.displayName })}
            onPress={handleEdit}
            hitSlop={6}
            style={styles.iconButton}
          >
            <Icon name="SlidersHorizontal" size={12} color={view.theme.colors.foregroundMuted} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.newWorkspaceCollectionA11y", {
              name: collection.displayName,
            })}
            onPress={handleCreate}
            hitSlop={6}
            style={styles.iconButton}
          >
            <Icon name="Plus" size={14} color={view.theme.colors.foregroundMuted} />
          </Pressable>
        </View>
      </View>

      {!collapsed || hasSearch ? (
        <View>
          <TopLevelGroup
            collectionId={collection.id}
            placements={collection.topLevelPlacements}
            extraDisplayPlacements={foldedTopLevelPlacements}
            projectRefsByKey={projectRefsByKey}
            hostsById={hostsById}
            view={view}
            collapsed={hasSearch ? false : topLevelCollapsed}
            workspaceSort={workspaceSort}
            showBackground={showBackground}
            showEmptyTopLevel={showEmptyTopLevel}
            showHostBadge={showHostBadge}
            searchQuery={subQuery}
            onToggleCollapse={onToggleTopLevel}
            onCreate={onCreateFromPlacements}
            onOpenProjectContextMenu={onOpenProjectContextMenu}
            onOpenWorkspaceContextMenu={onOpenWorkspaceContextMenu}
          />
          {primarySubProjects.map((sub) => (
            <ProjectBranch
              key={sub.id}
              project={sub}
              projectRefsByKey={projectRefsByKey}
              hostsById={hostsById}
              activeHostId={activeHostId}
              view={view}
              collapsed={hasSearch ? false : collapsedSubProjects.has(sub.id)}
              indentLevel="sub"
              nestedSubProjects={nestedByParentId.get(sub.id)}
              collapsedSubProjects={collapsedSubProjects}
              extraRegisteredPaths={registeredPaths}
              extraRegisteredRemotes={registeredRemotes}
              expandedDiscoveredDirs={expandedDiscoveredDirs}
              collapsedDiscoveredDirs={collapsedDiscoveredDirs}
              scanCache={scanCache}
              suppressScanErrorHostId={rootScanErrorHostId}
              workspaceSort={workspaceSort}
              showBackground={showBackground}
              showEmptyProjects={showEmptyProjects}
              showHostBadge={showHostBadge}
              searchQuery={subQuery}
              onToggleCollapse={onToggleSubProject}
              onToggleDiscoveredDir={onToggleDiscoveredDir}
              onCreate={onCreateFromPlacements}
              onCreateAtDiscoveredDir={onCreateAtDiscoveredDir}
              onOpenProjectContextMenu={onOpenProjectContextMenu}
              onOpenDiscoveredContextMenu={onOpenDiscoveredContextMenu}
              onOpenWorkspaceContextMenu={onOpenWorkspaceContextMenu}
            />
          ))}
          {scanPlacement && scanPlacement.isHostOnline ? (
            <DiscoveredDirList
              rootPath={scanPlacement.rootPath}
              parentKind={scanPlacement.kind}
              isCollectionRoot
              hostId={scanPlacement.hostId}
              hostLabel={scanPlacement.hostLabel}
              indent={18}
              searchQuery={subQuery}
              registeredPaths={registeredPaths}
              registeredRemotes={registeredRemotes}
              expandedDirs={expandedDiscoveredDirs}
              collapsedDirs={collapsedDiscoveredDirs}
              scanCache={scanCache}
              view={view}
              onToggleExpand={onToggleDiscoveredDir}
              onCreateAtDir={onCreateAtDiscoveredDir}
              onOpenContextMenu={onOpenDiscoveredContextMenu}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginTop: 4,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 8,
    paddingRight: 8,
    gap: 4,
  },
  headerPressable: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 4,
  },
  trailingActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  iconButton: {
    paddingHorizontal: 4,
    paddingVertical: 4,
    alignItems: "center",
    justifyContent: "center",
  },
});
