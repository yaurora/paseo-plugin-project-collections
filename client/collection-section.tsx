import { useCallback, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type {
  PluginHostSummary,
  PluginSidebarViewProps,
  ProjectRef,
  WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import {
  projectBindingKey,
  type HostProjectRecord,
  type LogicalCollection,
} from "../shared/aggregate";
import type { WorkspaceSortMode } from "../shared/settings";
import { resolveCollectionColor } from "./colors";
import {
  ProjectBranch,
  TopLevelGroup,
  type ProjectContextMenuTarget,
} from "./project-branch";
import { GroupStatusDot } from "./status-dot";
import { webContextMenuProps, type ContextMenuPosition } from "./web";
import type { WorkspaceMenuSnapshot } from "./workspace-row";

export function CollectionSection({
  collection,
  projectRefsByKey,
  hostsById,
  view,
  collapsed,
  topLevelCollapsed,
  collapsedSubProjects,
  workspaceSort,
  showBackground,
  showEmptyProjects,
  showEmptyTopLevel,
  showHostBadge,
  searchQuery,
  onToggleCollection,
  onToggleTopLevel,
  onToggleSubProject,
  onCreateInCollection,
  onCreateFromPlacements,
  onEditCollection,
  onOpenCollectionContextMenu,
  onOpenProjectContextMenu,
  onOpenWorkspaceContextMenu,
}: {
  collection: LogicalCollection;
  projectRefsByKey: ReadonlyMap<string, ProjectRef>;
  hostsById: ReadonlyMap<string, PluginHostSummary>;
  view: PluginSidebarViewProps;
  collapsed: boolean;
  topLevelCollapsed: boolean;
  collapsedSubProjects: ReadonlySet<string>;
  workspaceSort: WorkspaceSortMode;
  showBackground: boolean;
  showEmptyProjects: boolean;
  showEmptyTopLevel: boolean;
  showHostBadge: boolean;
  searchQuery: string;
  onToggleCollection(collectionId: string): void;
  onToggleTopLevel(collectionId: string): void;
  onToggleSubProject(subProjectId: string): void;
  onCreateInCollection(collection: LogicalCollection): void;
  onCreateFromPlacements(placements: readonly HostProjectRecord[], label: string): void;
  onEditCollection(collection: LogicalCollection): void;
  onOpenCollectionContextMenu(
    collection: LogicalCollection,
    anchor: ContextMenuPosition | null,
  ): void;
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
          accessibilityLabel={`${collapsed ? "Expand" : "Collapse"} collection ${collection.displayName}`}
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
            {collection.displayName}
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
            accessibilityLabel={`Edit collection ${collection.displayName}`}
            onPress={handleEdit}
            hitSlop={6}
            style={styles.iconButton}
          >
            <Icon name="SlidersHorizontal" size={12} color={view.theme.colors.foregroundMuted} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`New workspace in collection ${collection.displayName}`}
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
          {collection.subProjects.map((sub) => (
            <ProjectBranch
              key={sub.id}
              project={sub}
              projectRefsByKey={projectRefsByKey}
              hostsById={hostsById}
              view={view}
              collapsed={hasSearch ? false : collapsedSubProjects.has(sub.id)}
              indentLevel="sub"
              workspaceSort={workspaceSort}
              showBackground={showBackground}
              showEmptyProjects={showEmptyProjects}
              showHostBadge={showHostBadge}
              searchQuery={subQuery}
              onToggleCollapse={onToggleSubProject}
              onCreate={onCreateFromPlacements}
              onOpenProjectContextMenu={onOpenProjectContextMenu}
              onOpenWorkspaceContextMenu={onOpenWorkspaceContextMenu}
            />
          ))}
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
