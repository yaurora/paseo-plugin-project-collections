import { useCallback, useEffect, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  useTranslation,
  useWorkspaces,
  type PluginHostSummary,
  type PluginSidebarViewProps,
  type ProjectRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, ProjectIcon } from "@getpaseo/plugin/client/ui";
import {
  extractRemoteKey,
  projectBindingKey,
  type HostProjectRecord,
  type LogicalSubProject,
} from "../shared/aggregate";
import {
  buildNormalizedPathSet,
  filterVisibleChildDirs,
  shouldAutoScanInSidebar,
} from "../shared/directory-tree";
import type { WorkspaceSortMode } from "../shared/settings";
import { DiscoveredDirList, type DiscoveredDirTarget } from "./discovered-dirs";
import { messages } from "./messages";
import { GroupStatusDot } from "./status-dot";
import { pickScanPlacement, type SubReposCache } from "./use-sub-repos";
import { webContextMenuProps, type ContextMenuPosition } from "./web";
import { WorkspaceRow, type WorkspaceMenuSnapshot } from "./workspace-row";

export interface ProjectContextMenuTarget {
  label: string;
  placements: readonly HostProjectRecord[];
  isStandalone: boolean;
}

function useSortedProjectWorkspaces(input: {
  placementKeys: ReadonlySet<string>;
  workspaceSort: WorkspaceSortMode;
  showBackground: boolean;
  searchQuery: string;
}): readonly WorkspaceRef[] {
  const { placementKeys, workspaceSort, showBackground, searchQuery } = input;
  const normalizedQuery = searchQuery.trim().toLowerCase();

  return useWorkspaces({
    where: (item) => {
      if (!item.project) return false;
      if (item.pinnedAt) return false;
      if (!showBackground && item.background) return false;
      if (!placementKeys.has(item.project.key)) return false;
      if (!normalizedQuery) return true;
      const haystack = [
        item.title ?? "",
        item.name,
        item.branch ?? "",
        item.projectDisplayName ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    },
    orderBy: (a, b) => {
      if (workspaceSort === "name") {
        const left = a.title ?? a.name;
        const right = b.title ?? b.name;
        return left.localeCompare(right, undefined, { sensitivity: "base" });
      }
      const leftTime =
        workspaceSort === "lastPrompt"
          ? (a.lastPromptAt ?? a.createdAt ?? "")
          : (a.createdAt ?? "");
      const rightTime =
        workspaceSort === "lastPrompt"
          ? (b.lastPromptAt ?? b.createdAt ?? "")
          : (b.createdAt ?? "");
      if (leftTime === rightTime) {
        return (a.title ?? a.name).localeCompare(b.title ?? b.name, undefined, {
          sensitivity: "base",
        });
      }
      return rightTime.localeCompare(leftTime);
    },
  });
}

function resolvePrimaryRef(
  placements: readonly HostProjectRecord[],
  projectRefsByKey: ReadonlyMap<string, ProjectRef>,
): ProjectRef | null {
  for (const placement of placements) {
    if (placement.isHostOnline) {
      const ref = projectRefsByKey.get(projectBindingKey(placement.hostId, placement.projectId));
      if (ref) return ref;
    }
  }
  for (const placement of placements) {
    const ref = projectRefsByKey.get(projectBindingKey(placement.hostId, placement.projectId));
    if (ref) return ref;
  }
  return null;
}

export function TopLevelGroup({
  collectionId,
  placements,
  extraDisplayPlacements = [],
  projectRefsByKey,
  hostsById,
  view,
  collapsed,
  workspaceSort,
  showBackground,
  showEmptyTopLevel,
  showHostBadge,
  searchQuery,
  onToggleCollapse,
  onCreate,
  onOpenProjectContextMenu,
  onOpenWorkspaceContextMenu,
}: {
  collectionId: string;
  placements: readonly HostProjectRecord[];
  extraDisplayPlacements?: readonly HostProjectRecord[];
  projectRefsByKey: ReadonlyMap<string, ProjectRef>;
  hostsById: ReadonlyMap<string, PluginHostSummary>;
  view: PluginSidebarViewProps;
  collapsed: boolean;
  workspaceSort: WorkspaceSortMode;
  showBackground: boolean;
  showEmptyTopLevel: boolean;
  showHostBadge: boolean;
  searchQuery: string;
  onToggleCollapse(collectionId: string): void;
  onCreate(placements: readonly HostProjectRecord[], label: string): void;
  onOpenProjectContextMenu(
    target: ProjectContextMenuTarget,
    anchor: ContextMenuPosition | null,
  ): void;
  onOpenWorkspaceContextMenu(
    ref: WorkspaceRef,
    snapshot: WorkspaceMenuSnapshot,
    anchor: ContextMenuPosition | null,
  ): void;
}) {
  const { t } = useTranslation(messages);
  const displayPlacements = useMemo(
    () =>
      extraDisplayPlacements.length > 0
        ? [...placements, ...extraDisplayPlacements]
        : placements,
    [extraDisplayPlacements, placements],
  );
  const placementKeys = useMemo(() => {
    const set = new Set<string>();
    for (const p of displayPlacements) set.add(projectBindingKey(p.hostId, p.projectId));
    return set;
  }, [displayPlacements]);
  const hasDistinctProjectNames = useMemo(
    () => new Set(displayPlacements.map((p) => p.displayName)).size > 1,
    [displayPlacements],
  );

  const workspaces = useSortedProjectWorkspaces({
    placementKeys,
    workspaceSort,
    showBackground,
    searchQuery,
  });

  const handleToggle = useCallback(
    () => onToggleCollapse(collectionId),
    [collectionId, onToggleCollapse],
  );
  const handleCreate = useCallback(
    () => onCreate(placements, t("common.topLevel")),
    [onCreate, placements, t],
  );
  const handleLongPress = useCallback(() => {
    onOpenProjectContextMenu({ label: t("common.topLevel"), placements, isStandalone: false }, null);
  }, [onOpenProjectContextMenu, placements, t]);
  const contextMenuProps = useMemo(
    () =>
      webContextMenuProps((pos) => {
        onOpenProjectContextMenu({ label: t("common.topLevel"), placements, isStandalone: false }, pos);
      }),
    [onOpenProjectContextMenu, placements, t],
  );

  const headerStyle = useMemo(
    () => [
      styles.headerRow,
      {
        minHeight: view.layout.compact ? 34 : 26,
        paddingLeft: 18,
      },
    ],
    [view.layout.compact],
  );
  const labelStyle = useMemo(
    () => ({
      color: view.theme.colors.foregroundMuted,
      fontSize: view.theme.fontSize?.sm ?? 12,
      lineHeight: 16,
      flexShrink: 1,
    }),
    [view.theme.colors.foregroundMuted, view.theme.fontSize?.sm],
  );
  const countStyle = useMemo(
    () => ({
      color: view.theme.colors.foregroundMuted,
      fontSize: (view.theme.fontSize?.sm ?? 12) - 1,
    }),
    [view.theme.colors.foregroundMuted, view.theme.fontSize?.sm],
  );

  if (placements.length === 0) return null;
  if (workspaces.length === 0 && (!showEmptyTopLevel || searchQuery.trim().length > 0)) {
    return null;
  }

  return (
    <View>
      <View style={headerStyle} {...contextMenuProps}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            collapsed ? t("sidebar.expandTopLevelA11y") : t("sidebar.collapseTopLevelA11y")
          }
          onPress={handleToggle}
          onLongPress={handleLongPress}
          style={styles.headerPressable}
        >
          <Icon
            name={collapsed ? "ChevronRight" : "ChevronDown"}
            size={12}
            color={view.theme.colors.foregroundMuted}
          />
          <Icon name="Layers" size={13} color={view.theme.colors.foregroundMuted} />
          <Text numberOfLines={1} style={labelStyle}>
            {t("common.topLevel")}
          </Text>
          {workspaces.length > 0 ? <Text style={countStyle}>{workspaces.length}</Text> : null}
          {collapsed ? (
            <GroupStatusDot
              projectKeys={placementKeys}
              showBackground={showBackground}
              theme={view.theme}
            />
          ) : null}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.newTopLevelA11y")}
          onPress={handleCreate}
          hitSlop={6}
          style={styles.iconButton}
        >
          <Icon name="Plus" size={13} color={view.theme.colors.foregroundMuted} />
        </Pressable>
      </View>
      {!collapsed
        ? workspaces.map((wsRef) => (
            <WorkspaceRow
              key={wsRef.key}
              reference={wsRef}
              view={view}
              indent={34}
              hostLabel={hostsById.get(wsRef.hostId)?.label ?? wsRef.hostId}
              showHostBadge={showHostBadge}
              showProjectName={hasDistinctProjectNames}
              onOpenContextMenu={onOpenWorkspaceContextMenu}
            />
          ))
        : null}
      {!collapsed && workspaces.length === 0 && showEmptyTopLevel ? (
        <Text
          style={{
            color: view.theme.colors.foregroundMuted,
            fontSize: (view.theme.fontSize?.sm ?? 12) - 1,
            paddingLeft: 36,
            paddingVertical: 3,
          }}
        >
          {t("sidebar.noTopLevelWorkspaces")}
        </Text>
      ) : null}
    </View>
  );
}

export function ProjectBranch({
  project,
  projectRefsByKey,
  hostsById,
  activeHostId,
  view,
  collapsed,
  indentLevel,
  indentOffset = 0,
  nestedSubProjects = [],
  collapsedSubProjects,
  extraRegisteredPaths,
  extraRegisteredRemotes,
  expandedDiscoveredDirs,
  collapsedDiscoveredDirs,
  scanCache,
  workspaceSort,
  showBackground,
  showEmptyProjects,
  showHostBadge,
  searchQuery,
  onToggleCollapse,
  onToggleDiscoveredDir,
  onCreate,
  onCreateAtDiscoveredDir,
  onOpenProjectContextMenu,
  onOpenDiscoveredContextMenu,
  onOpenWorkspaceContextMenu,
}: {
  project: LogicalSubProject;
  projectRefsByKey: ReadonlyMap<string, ProjectRef>;
  hostsById: ReadonlyMap<string, PluginHostSummary>;
  activeHostId: string | null;
  view: PluginSidebarViewProps;
  collapsed: boolean;
  indentLevel: "sub" | "standalone";
  indentOffset?: number;
  nestedSubProjects?: readonly LogicalSubProject[];
  collapsedSubProjects?: ReadonlySet<string>;
  extraRegisteredPaths?: ReadonlySet<string>;
  extraRegisteredRemotes?: ReadonlySet<string>;
  expandedDiscoveredDirs: ReadonlySet<string>;
  collapsedDiscoveredDirs: ReadonlySet<string>;
  scanCache: SubReposCache;
  workspaceSort: WorkspaceSortMode;
  showBackground: boolean;
  showEmptyProjects: boolean;
  showHostBadge: boolean;
  searchQuery: string;
  onToggleCollapse(projectId: string): void;
  onToggleDiscoveredDir(dirPath: string, currentlyExpanded: boolean): void;
  onCreate(placements: readonly HostProjectRecord[], label: string): void;
  onCreateAtDiscoveredDir(target: DiscoveredDirTarget): void;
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
  const placementKeys = useMemo(() => {
    const set = new Set<string>();
    for (const p of project.placements) set.add(projectBindingKey(p.hostId, p.projectId));
    return set;
  }, [project.placements]);
  const dotProjectKeys = useMemo(() => {
    if (nestedSubProjects.length === 0) return placementKeys;
    const set = new Set(placementKeys);
    for (const child of nestedSubProjects) {
      for (const p of child.placements) set.add(projectBindingKey(p.hostId, p.projectId));
    }
    return set;
  }, [nestedSubProjects, placementKeys]);

  const workspaces = useSortedProjectWorkspaces({
    placementKeys,
    workspaceSort,
    showBackground,
    searchQuery,
  });

  const primaryRef = useMemo(
    () => resolvePrimaryRef(project.placements, projectRefsByKey),
    [project.placements, projectRefsByKey],
  );

  const uniqueHostCount = useMemo(
    () => new Set(project.placements.map((p) => p.hostId)).size,
    [project.placements],
  );

  const scanPlacement = useMemo(
    () => pickScanPlacement(project.placements, activeHostId),
    [activeHostId, project.placements],
  );

  const shouldShowDiscovered = Boolean(
    scanPlacement &&
      scanPlacement.isHostOnline &&
      shouldAutoScanInSidebar({ isCollectionRoot: false, kind: scanPlacement.kind }),
  );

  useEffect(() => {
    if (!shouldShowDiscovered || !scanPlacement) return;
    if (collapsed && !searchQuery.trim()) return;
    scanCache.ensureScan(scanPlacement.rootPath);
  }, [collapsed, scanCache, scanPlacement, searchQuery, shouldShowDiscovered]);

  const registeredPaths = useMemo(() => {
    const set = buildNormalizedPathSet(project.placements.map((p) => p.rootPath));
    if (extraRegisteredPaths) {
      for (const p of extraRegisteredPaths) set.add(p);
    }
    for (const child of nestedSubProjects) {
      for (const p of buildNormalizedPathSet(child.placements.map((cp) => cp.rootPath))) {
        set.add(p);
      }
    }
    return set;
  }, [extraRegisteredPaths, nestedSubProjects, project.placements]);
  const registeredRemotes = useMemo(() => {
    const set = new Set<string>();
    if (extraRegisteredRemotes) {
      for (const r of extraRegisteredRemotes) {
        const normalized = extractRemoteKey(r);
        if (normalized) set.add(normalized);
      }
    }
    for (const child of nestedSubProjects) {
      const normalized = extractRemoteKey(child.remoteKey);
      if (normalized) set.add(normalized);
    }
    return set;
  }, [extraRegisteredRemotes, nestedSubProjects]);

  const hasDiscoveredChildren = useMemo(() => {
    if (!scanPlacement || !shouldShowDiscovered) return false;
    const entry = scanCache.getScan(scanPlacement.rootPath);
    if (!entry || entry.status !== "ready") return false;
    return (
      filterVisibleChildDirs({
        parentKind: scanPlacement.kind,
        isCollectionRoot: false,
        scanned: entry.items,
        registeredPaths,
        registeredRemotes,
      }).length > 0
    );
  }, [registeredPaths, registeredRemotes, scanCache, scanPlacement, shouldShowDiscovered]);

  const matchesNameQuery = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return q.length > 0 && project.displayName.toLowerCase().includes(q);
  }, [project.displayName, searchQuery]);

  const handleToggle = useCallback(
    () => onToggleCollapse(project.id),
    [onToggleCollapse, project.id],
  );
  const handleCreate = useCallback(
    () => onCreate(project.placements, project.displayName),
    [onCreate, project.displayName, project.placements],
  );
  const handleLongPress = useCallback(() => {
    onOpenProjectContextMenu(
      {
        label: project.displayName,
        placements: project.placements,
        isStandalone: indentLevel === "standalone",
      },
      null,
    );
  }, [indentLevel, onOpenProjectContextMenu, project.displayName, project.placements]);
  const contextMenuProps = useMemo(
    () =>
      webContextMenuProps((pos) => {
        onOpenProjectContextMenu(
          {
            label: project.displayName,
            placements: project.placements,
            isStandalone: indentLevel === "standalone",
          },
          pos,
        );
      }),
    [indentLevel, onOpenProjectContextMenu, project.displayName, project.placements],
  );

  const leftPad = (indentLevel === "sub" ? 18 : 10) + indentOffset;
  const rowIndent = (indentLevel === "sub" ? 34 : 26) + indentOffset;

  const headerStyle = useMemo(
    () => [
      styles.headerRow,
      {
        minHeight: view.layout.compact ? 34 : 26,
        paddingLeft: leftPad,
      },
    ],
    [leftPad, view.layout.compact],
  );

  const titleStyle = useMemo(
    () => ({
      color: view.theme.colors.foreground,
      fontSize: view.theme.fontSize?.sm ?? 12,
      lineHeight: 16,
      flexShrink: 1,
    }),
    [view.theme.colors.foreground, view.theme.fontSize?.sm],
  );

  const metaStyle = useMemo(
    () => ({
      color: view.theme.colors.foregroundMuted,
      fontSize: (view.theme.fontSize?.sm ?? 12) - 1,
    }),
    [view.theme.colors.foregroundMuted, view.theme.fontSize?.sm],
  );

  const hasQuery = searchQuery.trim().length > 0;
  const hasVisibleBranchChildren = hasDiscoveredChildren || nestedSubProjects.length > 0;
  if (hasQuery && workspaces.length === 0 && !matchesNameQuery && !hasVisibleBranchChildren) {
    return null;
  }
  if (!hasQuery && !showEmptyProjects && workspaces.length === 0 && !hasVisibleBranchChildren) {
    return null;
  }

  return (
    <View>
      <View style={headerStyle} {...contextMenuProps}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            collapsed
              ? t("sidebar.expandProjectA11y", { name: project.displayName })
              : t("sidebar.collapseProjectA11y", { name: project.displayName })
          }
          onPress={handleToggle}
          onLongPress={handleLongPress}
          style={styles.headerPressable}
        >
          <Icon
            name={collapsed ? "ChevronRight" : "ChevronDown"}
            size={12}
            color={view.theme.colors.foregroundMuted}
          />
          {primaryRef ? (
            <ProjectIcon project={primaryRef} size={14} displayName={project.displayName} />
          ) : (
            <Icon name="Folder" size={14} color={view.theme.colors.foregroundMuted} />
          )}
          <Text numberOfLines={1} style={titleStyle}>
            {project.displayName}
          </Text>
          {uniqueHostCount > 1 ? <Text style={metaStyle}>· {uniqueHostCount}h</Text> : null}
          {collapsed ? (
            <GroupStatusDot
              projectKeys={dotProjectKeys}
              showBackground={showBackground}
              theme={view.theme}
            />
          ) : null}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.newWorkspaceProjectA11y", { name: project.displayName })}
          onPress={handleCreate}
          hitSlop={6}
          style={styles.iconButton}
        >
          <Icon name="Plus" size={13} color={view.theme.colors.foregroundMuted} />
        </Pressable>
      </View>
      {!collapsed
        ? workspaces.map((wsRef) => (
            <WorkspaceRow
              key={wsRef.key}
              reference={wsRef}
              view={view}
              indent={rowIndent}
              hostLabel={hostsById.get(wsRef.hostId)?.label ?? wsRef.hostId}
              showHostBadge={showHostBadge}
              onOpenContextMenu={onOpenWorkspaceContextMenu}
            />
          ))
        : null}
      {!collapsed
        ? nestedSubProjects.map((child) => (
            <ProjectBranch
              key={child.id}
              project={child}
              projectRefsByKey={projectRefsByKey}
              hostsById={hostsById}
              activeHostId={activeHostId}
              view={view}
              collapsed={
                hasQuery ? false : (collapsedSubProjects?.has(child.id) ?? false)
              }
              indentLevel={indentLevel}
              indentOffset={indentOffset + 14}
              collapsedSubProjects={collapsedSubProjects}
              extraRegisteredPaths={registeredPaths}
              extraRegisteredRemotes={registeredRemotes}
              expandedDiscoveredDirs={expandedDiscoveredDirs}
              collapsedDiscoveredDirs={collapsedDiscoveredDirs}
              scanCache={scanCache}
              workspaceSort={workspaceSort}
              showBackground={showBackground}
              showEmptyProjects={showEmptyProjects}
              showHostBadge={showHostBadge}
              searchQuery={searchQuery}
              onToggleCollapse={onToggleCollapse}
              onToggleDiscoveredDir={onToggleDiscoveredDir}
              onCreate={onCreate}
              onCreateAtDiscoveredDir={onCreateAtDiscoveredDir}
              onOpenProjectContextMenu={onOpenProjectContextMenu}
              onOpenDiscoveredContextMenu={onOpenDiscoveredContextMenu}
              onOpenWorkspaceContextMenu={onOpenWorkspaceContextMenu}
            />
          ))
        : null}
      {!collapsed && shouldShowDiscovered && scanPlacement ? (
        <DiscoveredDirList
          rootPath={scanPlacement.rootPath}
          parentKind={scanPlacement.kind}
          hostId={scanPlacement.hostId}
          hostLabel={scanPlacement.hostLabel}
          indent={rowIndent}
          searchQuery={searchQuery}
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
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingRight: 8,
    paddingVertical: 2,
    gap: 4,
  },
  headerPressable: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 2,
  },
  iconButton: {
    paddingHorizontal: 4,
    paddingVertical: 4,
    alignItems: "center",
    justifyContent: "center",
  },
});
