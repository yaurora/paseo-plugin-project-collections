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
  formatScanError,
  shouldAutoScanInSidebar,
  shouldRenderSidebarScanError,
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

function shouldHideTopLevelGroup(
  placementsCount: number,
  workspacesCount: number,
  showEmptyTopLevel: boolean,
  searchQuery: string,
): boolean {
  if (placementsCount === 0) return true;
  return workspacesCount === 0 && (!showEmptyTopLevel || searchQuery.trim().length > 0);
}

function TopLevelGroupBody({
  workspaces,
  showEmptyTopLevel,
  hostsById,
  showHostBadge,
  showProjectName,
  view,
  onOpenWorkspaceContextMenu,
}: {
  workspaces: readonly WorkspaceRef[];
  showEmptyTopLevel: boolean;
  hostsById: ReadonlyMap<string, PluginHostSummary>;
  showHostBadge: boolean;
  showProjectName: boolean;
  view: PluginSidebarViewProps;
  onOpenWorkspaceContextMenu(
    ref: WorkspaceRef,
    snapshot: WorkspaceMenuSnapshot,
    anchor: ContextMenuPosition | null,
  ): void;
}) {
  const { t } = useTranslation(messages);
  if (workspaces.length === 0) {
    if (!showEmptyTopLevel) return null;
    return (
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
    );
  }
  return (
    <>
      {workspaces.map((wsRef) => (
        <WorkspaceRow
          key={wsRef.key}
          reference={wsRef}
          view={view}
          indent={34}
          hostLabel={hostsById.get(wsRef.hostId)?.label ?? wsRef.hostId}
          showHostBadge={showHostBadge}
          showProjectName={showProjectName}
          onOpenContextMenu={onOpenWorkspaceContextMenu}
        />
      ))}
    </>
  );
}

export function TopLevelGroup({
  collectionId,
  placements,
  extraDisplayPlacements = [],
  projectRefsByKey: _projectRefsByKey,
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

  if (shouldHideTopLevelGroup(placements.length, workspaces.length, showEmptyTopLevel, searchQuery)) {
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
      {!collapsed ? (
        <TopLevelGroupBody
          workspaces={workspaces}
          showEmptyTopLevel={showEmptyTopLevel}
          hostsById={hostsById}
          showHostBadge={showHostBadge}
          showProjectName={hasDistinctProjectNames}
          view={view}
          onOpenWorkspaceContextMenu={onOpenWorkspaceContextMenu}
        />
      ) : null}
    </View>
  );
}

function shouldHideProjectBranch(input: {
  hasQuery: boolean;
  showEmptyProjects: boolean;
  workspacesCount: number;
  matchesNameQuery: boolean;
  hasVisibleBranchChildren: boolean;
}): boolean {
  const { hasQuery, showEmptyProjects, workspacesCount, matchesNameQuery, hasVisibleBranchChildren } =
    input;
  if (hasQuery) {
    return workspacesCount === 0 && !matchesNameQuery && !hasVisibleBranchChildren;
  }
  return !showEmptyProjects && workspacesCount === 0 && !hasVisibleBranchChildren;
}

function ProjectBranchBody({
  workspaces,
  nestedSubProjects,
  shouldShowDiscovered,
  scanPlacement,
  projectRefsByKey,
  hostsById,
  activeHostId,
  view,
  indentLevel,
  indentOffset,
  rowIndent,
  collapsedSubProjects,
  registeredPaths,
  registeredRemotes,
  expandedDiscoveredDirs,
  collapsedDiscoveredDirs,
  scanCache,
  suppressScanErrorHostId,
  workspaceSort,
  showBackground,
  showEmptyProjects,
  showHostBadge,
  searchQuery,
  hasQuery,
  onToggleCollapse,
  onToggleDiscoveredDir,
  onCreate,
  onCreateAtDiscoveredDir,
  onOpenProjectContextMenu,
  onOpenDiscoveredContextMenu,
  onOpenWorkspaceContextMenu,
}: {
  workspaces: readonly WorkspaceRef[];
  nestedSubProjects: readonly LogicalSubProject[];
  shouldShowDiscovered: boolean;
  scanPlacement: HostProjectRecord | null;
  projectRefsByKey: ReadonlyMap<string, ProjectRef>;
  hostsById: ReadonlyMap<string, PluginHostSummary>;
  activeHostId: string | null;
  view: PluginSidebarViewProps;
  indentLevel: "sub" | "standalone";
  indentOffset: number;
  rowIndent: number;
  collapsedSubProjects?: ReadonlySet<string>;
  registeredPaths: ReadonlySet<string>;
  registeredRemotes: ReadonlySet<string>;
  expandedDiscoveredDirs: ReadonlySet<string>;
  collapsedDiscoveredDirs: ReadonlySet<string>;
  scanCache: SubReposCache;
  suppressScanErrorHostId?: string | null;
  workspaceSort: WorkspaceSortMode;
  showBackground: boolean;
  showEmptyProjects: boolean;
  showHostBadge: boolean;
  searchQuery: string;
  hasQuery: boolean;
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
  return (
    <>
      {workspaces.map((wsRef) => (
        <WorkspaceRow
          key={wsRef.key}
          reference={wsRef}
          view={view}
          indent={rowIndent}
          hostLabel={hostsById.get(wsRef.hostId)?.label ?? wsRef.hostId}
          showHostBadge={showHostBadge}
          onOpenContextMenu={onOpenWorkspaceContextMenu}
        />
      ))}
      {nestedSubProjects.map((child) => (
        <ProjectBranch
          key={child.id}
          project={child}
          projectRefsByKey={projectRefsByKey}
          hostsById={hostsById}
          activeHostId={activeHostId}
          view={view}
          collapsed={hasQuery ? false : (collapsedSubProjects?.has(child.id) ?? false)}
          indentLevel={indentLevel}
          indentOffset={indentOffset + 14}
          collapsedSubProjects={collapsedSubProjects}
          extraRegisteredPaths={registeredPaths}
          extraRegisteredRemotes={registeredRemotes}
          expandedDiscoveredDirs={expandedDiscoveredDirs}
          collapsedDiscoveredDirs={collapsedDiscoveredDirs}
          scanCache={scanCache}
          suppressScanErrorHostId={suppressScanErrorHostId}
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
      ))}
      {shouldShowDiscovered && scanPlacement ? (
        <DiscoveredDirList
          rootPath={scanPlacement.rootPath}
          parentKind={scanPlacement.kind}
          suppressScanError={Boolean(
            suppressScanErrorHostId && scanPlacement.hostId === suppressScanErrorHostId,
          )}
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
    </>
  );
}

function buildBranchRegisteredSets(input: {
  project: LogicalSubProject;
  nestedSubProjects: readonly LogicalSubProject[];
  extraRegisteredPaths?: ReadonlySet<string>;
  extraRegisteredRemotes?: ReadonlySet<string>;
}) {
  const registeredPaths = buildNormalizedPathSet(input.project.placements.map((p) => p.rootPath));
  if (input.extraRegisteredPaths) {
    for (const p of input.extraRegisteredPaths) registeredPaths.add(p);
  }
  const registeredRemotes = new Set<string>();
  if (input.extraRegisteredRemotes) {
    for (const r of input.extraRegisteredRemotes) {
      const normalized = extractRemoteKey(r);
      if (normalized) registeredRemotes.add(normalized);
    }
  }
  for (const child of input.nestedSubProjects) {
    for (const p of buildNormalizedPathSet(child.placements.map((cp) => cp.rootPath))) {
      registeredPaths.add(p);
    }
    const normalized = extractRemoteKey(child.remoteKey);
    if (normalized) registeredRemotes.add(normalized);
  }
  return { registeredPaths, registeredRemotes };
}

function buildProjectBranchStyles(
  theme: PluginSidebarViewProps["theme"],
  compact: boolean,
  leftPad: number,
) {
  const smFont = theme.fontSize?.sm ?? 12;
  return {
    headerStyle: [
      styles.headerRow,
      { minHeight: compact ? 34 : 26, paddingLeft: leftPad },
    ],
    titleStyle: {
      color: theme.colors.foreground,
      fontSize: smFont,
      lineHeight: 16,
      flexShrink: 1,
    },
    metaStyle: {
      color: theme.colors.foregroundMuted,
      fontSize: smFont - 1,
    },
    missingTagStyle: [
      styles.missingTag,
      {
        color: theme.colors.foregroundMuted,
        fontSize: Math.max(9, smFont - 2),
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      },
    ],
  };
}

function resolveBranchScanState(input: {
  shouldShowDiscovered: boolean;
  scanPlacement: HostProjectRecord | null;
  scanCache: SubReposCache;
  registeredPaths: ReadonlySet<string>;
  registeredRemotes: ReadonlySet<string>;
  nestedSubProjectsCount: number;
  suppressScanErrorHostId?: string | null;
}): {
  hasVisibleBranchChildren: boolean;
  isLocalDirMissing: boolean;
} {
  const {
    shouldShowDiscovered,
    scanPlacement,
    scanCache,
    registeredPaths,
    registeredRemotes,
    nestedSubProjectsCount,
    suppressScanErrorHostId,
  } = input;
  const hasNested = nestedSubProjectsCount > 0;
  if (!scanPlacement || !shouldShowDiscovered) {
    return { hasVisibleBranchChildren: hasNested, isLocalDirMissing: false };
  }
  const scanEntry = scanCache.getScan(scanPlacement.hostId, scanPlacement.rootPath);
  if (!scanEntry) {
    return { hasVisibleBranchChildren: hasNested, isLocalDirMissing: false };
  }
  if (scanEntry.status === "error") {
    const { isMissing } = formatScanError(scanEntry.error);
    const suppressed = Boolean(
      suppressScanErrorHostId && scanPlacement.hostId === suppressScanErrorHostId,
    );
    const showError = shouldRenderSidebarScanError({
      isCollectionRoot: false,
      isMissing,
      suppressScanError: suppressed,
    });
    const isKnownLocalHost = Boolean(
      scanCache.pluginHostId && scanPlacement.hostId === scanCache.pluginHostId,
    );
    return {
      hasVisibleBranchChildren: hasNested || showError,
      isLocalDirMissing: isMissing && isKnownLocalHost,
    };
  }
  if (scanEntry.status !== "ready") {
    return { hasVisibleBranchChildren: hasNested, isLocalDirMissing: false };
  }
  const hasDiscovered =
    filterVisibleChildDirs({
      parentKind: scanPlacement.kind,
      isCollectionRoot: false,
      scanned: scanEntry.items,
      registeredPaths,
      registeredRemotes,
    }).length > 0;
  return { hasVisibleBranchChildren: hasNested || hasDiscovered, isLocalDirMissing: false };
}

function buildProjectBranchHeaderData(
  project: LogicalSubProject,
  nestedSubProjects: readonly LogicalSubProject[],
) {
  const placementKeys = new Set<string>();
  for (const p of project.placements) placementKeys.add(projectBindingKey(p.hostId, p.projectId));
  const dotProjectKeys = new Set(placementKeys);
  for (const child of nestedSubProjects) {
    for (const p of child.placements) dotProjectKeys.add(projectBindingKey(p.hostId, p.projectId));
  }
  const uniqueHostCount = new Set(project.placements.map((p) => p.hostId)).size;
  return { placementKeys, dotProjectKeys, uniqueHostCount };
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
  suppressScanErrorHostId,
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
  suppressScanErrorHostId?: string | null;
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
  const { placementKeys, dotProjectKeys, uniqueHostCount } = useMemo(
    () => buildProjectBranchHeaderData(project, nestedSubProjects),
    [nestedSubProjects, project],
  );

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

  const scanPlacement = useMemo(
    () => pickScanPlacement(project.placements, activeHostId, scanCache),
    [activeHostId, project.placements, scanCache],
  );

  const shouldShowDiscovered = Boolean(
    scanPlacement &&
      scanPlacement.isHostOnline &&
      shouldAutoScanInSidebar({ isCollectionRoot: false, kind: scanPlacement.kind }),
  );

  useEffect(() => {
    if (!shouldShowDiscovered || !scanPlacement) return;
    if (collapsed && !searchQuery.trim()) return;
    scanCache.ensureScan(scanPlacement.hostId, scanPlacement.rootPath);
  }, [collapsed, scanCache, scanPlacement, searchQuery, shouldShowDiscovered]);

  const { registeredPaths, registeredRemotes } = useMemo(
    () =>
      buildBranchRegisteredSets({
        project,
        nestedSubProjects,
        extraRegisteredPaths,
        extraRegisteredRemotes,
      }),
    [extraRegisteredPaths, extraRegisteredRemotes, nestedSubProjects, project],
  );

  const { hasVisibleBranchChildren, isLocalDirMissing } = useMemo(
    () =>
      resolveBranchScanState({
        shouldShowDiscovered,
        scanPlacement,
        scanCache,
        registeredPaths,
        registeredRemotes,
        nestedSubProjectsCount: nestedSubProjects.length,
        suppressScanErrorHostId,
      }),
    [
      nestedSubProjects.length,
      registeredPaths,
      registeredRemotes,
      scanCache,
      scanPlacement,
      shouldShowDiscovered,
      suppressScanErrorHostId,
    ],
  );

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
  const openMenu = useCallback(
    (pos: ContextMenuPosition | null) => {
      onOpenProjectContextMenu(
        {
          label: project.displayName,
          placements: project.placements,
          isStandalone: indentLevel === "standalone",
        },
        pos,
      );
    },
    [indentLevel, onOpenProjectContextMenu, project.displayName, project.placements],
  );
  const handleLongPress = useCallback(() => openMenu(null), [openMenu]);
  const contextMenuProps = useMemo(() => webContextMenuProps(openMenu), [openMenu]);

  const leftPad = (indentLevel === "sub" ? 18 : 10) + indentOffset;
  const rowIndent = (indentLevel === "sub" ? 34 : 26) + indentOffset;
  const { headerStyle, titleStyle, metaStyle, missingTagStyle } = useMemo(
    () => buildProjectBranchStyles(view.theme, view.layout.compact, leftPad),
    [leftPad, view.layout.compact, view.theme],
  );

  const hasQuery = searchQuery.trim().length > 0;
  if (
    shouldHideProjectBranch({
      hasQuery,
      showEmptyProjects,
      workspacesCount: workspaces.length,
      matchesNameQuery,
      hasVisibleBranchChildren,
    })
  ) {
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
          {isLocalDirMissing ? (
            <Text style={missingTagStyle}>{t("sidebar.dirMissingTag")}</Text>
          ) : null}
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
      {!collapsed ? (
        <ProjectBranchBody
          workspaces={workspaces}
          nestedSubProjects={nestedSubProjects}
          shouldShowDiscovered={shouldShowDiscovered}
          scanPlacement={scanPlacement}
          projectRefsByKey={projectRefsByKey}
          hostsById={hostsById}
          activeHostId={activeHostId}
          view={view}
          indentLevel={indentLevel}
          indentOffset={indentOffset}
          rowIndent={rowIndent}
          collapsedSubProjects={collapsedSubProjects}
          registeredPaths={registeredPaths}
          registeredRemotes={registeredRemotes}
          expandedDiscoveredDirs={expandedDiscoveredDirs}
          collapsedDiscoveredDirs={collapsedDiscoveredDirs}
          scanCache={scanCache}
          suppressScanErrorHostId={suppressScanErrorHostId}
          workspaceSort={workspaceSort}
          showBackground={showBackground}
          showEmptyProjects={showEmptyProjects}
          showHostBadge={showHostBadge}
          searchQuery={searchQuery}
          hasQuery={hasQuery}
          onToggleCollapse={onToggleCollapse}
          onToggleDiscoveredDir={onToggleDiscoveredDir}
          onCreate={onCreate}
          onCreateAtDiscoveredDir={onCreateAtDiscoveredDir}
          onOpenProjectContextMenu={onOpenProjectContextMenu}
          onOpenDiscoveredContextMenu={onOpenDiscoveredContextMenu}
          onOpenWorkspaceContextMenu={onOpenWorkspaceContextMenu}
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
  missingTag: {
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 0,
    overflow: "hidden",
    flexShrink: 0,
  },
});
