import { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  getPaseoClient,
  openExternalUrl,
  usePaseo,
  useRpc,
  useSettings,
  useTranslation,
  useWorkspaces,
  type PluginSidebarViewProps,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { copyText, Icon, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import {
  buildCollectionDisplayLabels,
  buildProjectCollections,
  normalizePathForContainment,
  projectBindingKey,
  type HostProjectRecord,
  type LogicalCollection,
} from "../shared/aggregate";
import { openInFileManagerRpc } from "../shared/rpc";
import {
  collectionsConfig,
  DEFAULT_COLLECTIONS_CONFIG,
  DEFAULT_SIDEBAR_VIEW_STATE,
  sidebarViewState,
  STANDALONE_FILTER_ID,
} from "../shared/settings";
import { CollectionSection } from "./collection-section";
import { resolveCollectionColor } from "./colors";
import { FloatingContextMenu, type ContextMenuItemEntry } from "./context-menu";
import { CreateModal, type CreateModalTarget } from "./create-modal";
import type { DiscoveredDirTarget } from "./discovered-dirs";
import { ManageCollectionModal, type ManageModalState } from "./manage-modal";
import { messages } from "./messages";
import { ProjectBranch, type ProjectContextMenuTarget } from "./project-branch";
import {
  ProjectSettingsModal,
  type ProjectSettingsModalTarget,
} from "./project-settings-modal";
import {
  ExportSessionModal,
  MoveProjectToCollectionModal,
  SessionTransferModal,
  type MoveProjectTarget,
  type SessionTransferModalState,
} from "./session-modals";
import { GroupStatusDot } from "./status-dot";
import { ProjectSnapshotFallbacks, useAggregatedProjects } from "./use-project-keys";
import { pickScanPlacement, useSubReposCache } from "./use-sub-repos";
import type { ContextMenuPosition } from "./web";
import {
  WorkspaceForceArchiveModal,
  WorkspaceLabelsModal,
  WorkspaceRenameModal,
  WorkspaceRow,
  type ForceArchiveTarget,
  type WorkspaceMenuSnapshot,
  type WorkspaceTarget,
} from "./workspace-row";

function toggleInList(list: readonly string[], id: string): string[] {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
}

function pickPrimaryPlacement(
  placements: readonly HostProjectRecord[],
  activeHostId: string | null,
): HostProjectRecord | null {
  if (placements.length === 0) return null;
  return (
    placements.find((p) => p.isHostOnline && p.hostId === activeHostId) ??
    placements.find((p) => p.isHostOnline) ??
    placements[0] ??
    null
  );
}

type ActiveContextMenu =
  | {
      kind: "collection";
      collection: LogicalCollection;
      anchor: ContextMenuPosition | null;
    }
  | {
      kind: "project";
      target: ProjectContextMenuTarget;
      anchor: ContextMenuPosition | null;
    }
  | {
      kind: "discovered";
      target: DiscoveredDirTarget;
      anchor: ContextMenuPosition | null;
    }
  | {
      kind: "workspace";
      target: WorkspaceTarget;
      anchor: ContextMenuPosition | null;
    };

function useAppTranslation() {
  return useTranslation(messages);
}
type TranslateFn = ReturnType<typeof useAppTranslation>["t"];
type OpenWorkspaceMenuFn = (
  reference: WorkspaceRef,
  snapshot: WorkspaceMenuSnapshot,
  anchor: ContextMenuPosition | null,
) => void;

interface ContextMenuBuildActions {
  activeHostId: string | null;
  t: TranslateFn;
  handleCopyText(text: string, message: string): Promise<void>;
  handleOpenFolder(dirPath: string): Promise<void>;
  handleTogglePin(target: WorkspaceTarget): Promise<void>;
  handleArchiveWorkspace(target: WorkspaceTarget): Promise<void>;
  handleCreateFromPlacements(placements: readonly HostProjectRecord[], label: string): void;
  handleCreateInCollection(collection: LogicalCollection): void;
  handleEditCollection(collection: LogicalCollection): void;
  handleSetCollectionChildrenCollapsed(collection: LogicalCollection, collapsed: boolean): void;
  handleRemoveOrUngroupCollection(collection: LogicalCollection): Promise<void>;
  createWorkspaceDirectlyAtDir(target: DiscoveredDirTarget): Promise<void>;
  setCreateTarget(target: CreateModalTarget | null): void;
  setRenameTarget(target: WorkspaceTarget | null): void;
  setLabelsTarget(target: WorkspaceTarget | null): void;
  setExportTarget(target: WorkspaceTarget | null): void;
  setTransferState(state: SessionTransferModalState | null): void;
  setMoveProjectTarget(target: MoveProjectTarget | null): void;
  setProjectSettingsTarget(target: ProjectSettingsModalTarget | null): void;
  onSwitchDefaultSidebar?: () => void;
}

function buildWorkspaceMenu(
  target: WorkspaceTarget,
  actions: ContextMenuBuildActions,
): { title: string; items: ContextMenuItemEntry[] } {
  const { t } = actions;
  const items: ContextMenuItemEntry[] = [];
  if (target.snapshot.directory) {
    items.push({
      kind: "item",
      id: "copy-path",
      label: t("menu.copyPath"),
      icon: "Copy",
      onSelect: () => void actions.handleCopyText(target.snapshot.directory, t("sidebar.copiedPath")),
    });
  }
  if (target.snapshot.branch) {
    items.push({
      kind: "item",
      id: "copy-branch",
      label: t("menu.copyBranch"),
      icon: "GitBranch",
      onSelect: () => void actions.handleCopyText(target.snapshot.branch!, t("sidebar.copiedBranch")),
    });
  }
  items.push(
    { kind: "item", id: "rename", label: t("menu.rename"), icon: "Pencil", onSelect: () => actions.setRenameTarget(target) },
    {
      kind: "item",
      id: "pin",
      label: target.snapshot.pinned ? t("menu.unpin") : t("menu.pin"),
      icon: target.snapshot.pinned ? "PinOff" : "Pin",
      onSelect: () => void actions.handleTogglePin(target),
    },
    { kind: "item", id: "labels", label: t("menu.labels"), icon: "Tag", onSelect: () => actions.setLabelsTarget(target) },
  );
  if (target.snapshot.directory) {
    items.push({
      kind: "item",
      id: "open-folder",
      label: t("menu.openFileManager"),
      icon: "FolderOpen",
      onSelect: () => void actions.handleOpenFolder(target.snapshot.directory),
    });
  }
  items.push(
    { kind: "item", id: "move-session", label: t("menu.moveSession"), icon: "ArrowRightLeft", onSelect: () => actions.setTransferState({ mode: "move", target }) },
    { kind: "item", id: "handoff-session", label: t("menu.handoffSession"), icon: "Send", onSelect: () => actions.setTransferState({ mode: "handoff", target }) },
    { kind: "item", id: "export-session", label: t("menu.exportSession"), icon: "Download", onSelect: () => actions.setExportTarget(target) },
    { kind: "separator", id: "sep-archive" },
    { kind: "item", id: "archive", label: t("menu.archiveWorkspace"), icon: "Archive", tone: "danger", onSelect: () => void actions.handleArchiveWorkspace(target) },
  );
  return { title: target.snapshot.title || t("common.workspaceFallback"), items };
}

function buildDiscoveredMenu(
  target: DiscoveredDirTarget,
  actions: ContextMenuBuildActions,
): { title: string; items: ContextMenuItemEntry[] } {
  const { t } = actions;
  const opensLevelPicker = !target.isGit && target.hasChildren;
  const items: ContextMenuItemEntry[] = [
    { kind: "item", id: "new-session-here", label: t("menu.newSessionHere"), icon: "Plus", onSelect: () => void actions.createWorkspaceDirectlyAtDir(target) },
  ];
  if (target.hasChildren) {
    items.push({
      kind: "item",
      id: "new-session-level",
      label: opensLevelPicker ? t("menu.newSessionChooseLevel") : t("menu.browseSubdirs"),
      icon: "Layers",
      onSelect: () =>
        actions.setCreateTarget({
          kind: "directory",
          label: target.name,
          hostId: target.hostId,
          hostLabel: target.hostLabel,
          rootPath: target.path,
          isGit: target.isGit,
        }),
    });
  }
  items.push(
    { kind: "item", id: "copy-path", label: t("menu.copyPath"), icon: "Copy", onSelect: () => void actions.handleCopyText(target.path, t("sidebar.copiedFolderPath")) },
    { kind: "item", id: "open-folder", label: t("menu.openFileManager"), icon: "FolderOpen", onSelect: () => void actions.handleOpenFolder(target.path) },
  );
  return { title: target.name, items };
}

function buildProjectCopyItems(
  target: ProjectContextMenuTarget,
  primary: HostProjectRecord | null,
  actions: ContextMenuBuildActions,
): ContextMenuItemEntry[] {
  const { t } = actions;
  if (target.placements.length === 1 && primary) {
    return [
      {
        kind: "item",
        id: "copy-path",
        label: t("menu.copyPath"),
        icon: "Copy",
        onSelect: () => void actions.handleCopyText(primary.rootPath, t("sidebar.copiedProjectPath")),
      },
    ];
  }
  return target.placements.map((placement) => ({
    kind: "item",
    id: `copy-path:${placement.hostId}:${placement.projectId}`,
    label: t("menu.copyPathHost", { host: placement.hostLabel }),
    icon: "Copy",
    onSelect: () =>
      void actions.handleCopyText(
        placement.rootPath,
        t("sidebar.copiedHostPath", { host: placement.hostLabel }),
      ),
  }));
}

function buildProjectMenu(
  target: ProjectContextMenuTarget,
  actions: ContextMenuBuildActions,
): { title: string; items: ContextMenuItemEntry[] } {
  const { t } = actions;
  const primary = pickScanPlacement(target.placements, actions.activeHostId);
  const items: ContextMenuItemEntry[] = [
    {
      kind: "item",
      id: "new-workspace",
      label: t("menu.newWorkspace"),
      icon: "Plus",
      disabled: target.placements.every((p) => !p.isHostOnline),
      onSelect: () => actions.handleCreateFromPlacements(target.placements, target.label),
    },
  ];
  if (primary?.isHostOnline) {
    items.push({
      kind: "item",
      id: "browse-levels",
      label: t("menu.newSessionChooseLevel"),
      icon: "Layers",
      onSelect: () =>
        actions.setCreateTarget({
          kind: "directory",
          label: target.label,
          hostId: primary.hostId,
          hostLabel: primary.hostLabel,
          rootPath: primary.rootPath,
          isGit: primary.kind === "git",
        }),
    });
  }
  items.push(...buildProjectCopyItems(target, primary, actions));
  if (primary) {
    items.push(
      { kind: "item", id: "open-folder", label: t("menu.openFileManager"), icon: "FolderOpen", onSelect: () => void actions.handleOpenFolder(primary.rootPath) },
      { kind: "item", id: "move-to-collection", label: t("menu.moveToCollection"), icon: "FolderInput", onSelect: () => actions.setMoveProjectTarget({ label: target.label, project: primary }) },
      { kind: "item", id: "project-settings", label: t("menu.projectSettings"), icon: "SlidersHorizontal", onSelect: () => actions.setProjectSettingsTarget({ label: target.label, project: primary }) },
    );
  }
  items.push(
    { kind: "separator", id: "sep-native" },
    { kind: "item", id: "open-hosts-settings", label: t("menu.openHostsSettings"), icon: "Settings", detail: t("common.native"), onSelect: () => void openExternalUrl("paseo://settings/hosts") },
  );
  if (actions.onSwitchDefaultSidebar) {
    items.push({ kind: "item", id: "switch-default-sidebar", label: t("menu.switchDefaultSidebar"), icon: "PanelLeft", tone: "muted", onSelect: actions.onSwitchDefaultSidebar });
  }
  return { title: target.label, items };
}

function buildCollectionMenu(
  collection: LogicalCollection,
  actions: ContextMenuBuildActions,
): { title: string; items: ContextMenuItemEntry[] } {
  const { t } = actions;
  const primaryTopLevel = pickPrimaryPlacement(collection.topLevelPlacements, actions.activeHostId);
  const items: ContextMenuItemEntry[] = [
    { kind: "item", id: "new-session", label: t("menu.newSessionCollection"), icon: "Plus", onSelect: () => actions.handleCreateInCollection(collection) },
  ];
  if (collection.topLevelPlacements.some((p) => p.isHostOnline)) {
    items.push({ kind: "item", id: "new-top-level", label: t("menu.newTopLevelWorkspace"), icon: "Layers", onSelect: () => actions.handleCreateFromPlacements(collection.topLevelPlacements, t("common.topLevel")) });
  }
  if (primaryTopLevel) {
    items.push(
      { kind: "item", id: "copy-top-path", label: t("menu.copyTopLevelPath"), icon: "Copy", onSelect: () => void actions.handleCopyText(primaryTopLevel.rootPath, t("sidebar.copiedTopLevelPath")) },
      { kind: "item", id: "open-top-folder", label: t("menu.openTopLevelFolder"), icon: "FolderOpen", onSelect: () => void actions.handleOpenFolder(primaryTopLevel.rootPath) },
    );
  }
  items.push(
    { kind: "separator", id: "sep-manage" },
    { kind: "item", id: "edit-collection", label: t("menu.editCollection"), icon: "SlidersHorizontal", onSelect: () => actions.handleEditCollection(collection) },
    { kind: "item", id: "expand-all", label: t("menu.expandAllSubs"), icon: "ChevronDown", onSelect: () => actions.handleSetCollectionChildrenCollapsed(collection, false) },
    { kind: "item", id: "collapse-all", label: t("menu.collapseAllSubs"), icon: "ChevronRight", onSelect: () => actions.handleSetCollectionChildrenCollapsed(collection, true) },
    { kind: "item", id: "remove-or-ungroup", label: collection.isExplicit ? t("menu.deleteOverride") : t("menu.ungroupAuto"), icon: collection.isExplicit ? "Trash2" : "X", tone: "danger", onSelect: () => void actions.handleRemoveOrUngroupCollection(collection) },
  );
  return { title: collection.displayName, items };
}

function buildContextMenuModel(
  contextMenu: ActiveContextMenu | null,
  actions: ContextMenuBuildActions,
): { title: string; items: ContextMenuItemEntry[] } {
  if (!contextMenu) return { title: "", items: [] };
  switch (contextMenu.kind) {
    case "workspace":
      return buildWorkspaceMenu(contextMenu.target, actions);
    case "discovered":
      return buildDiscoveredMenu(contextMenu.target, actions);
    case "project":
      return buildProjectMenu(contextMenu.target, actions);
    case "collection":
      return buildCollectionMenu(contextMenu.collection, actions);
  }
}

function resolveExportMeta(
  exportTarget: WorkspaceTarget | null,
  aggregated: ReturnType<typeof useAggregatedProjects>,
): { hostLabel: string; projectName: string | null } {
  if (!exportTarget) return { hostLabel: "", projectName: null };
  const hostId = exportTarget.reference.hostId;
  const dir = exportTarget.snapshot.directory;
  return {
    hostLabel: aggregated.hostsById.get(hostId)?.label ?? hostId,
    projectName:
      aggregated.records.find((p) => p.hostId === hostId && p.rootPath === dir)?.displayName ??
      null,
  };
}

function SidebarNoticeBoxes({
  settingsStatus,
  failedHostLabels,
  pluginHostError,
  theme,
  mutedStyle,
  t,
  onRefresh,
}: {
  settingsStatus: string;
  failedHostLabels: readonly string[];
  pluginHostError: string | null;
  theme: PluginSidebarViewProps["theme"];
  mutedStyle: { color: string; fontSize: number };
  t: ContextMenuBuildActions["t"];
  onRefresh(): void;
}) {
  const showSettingsNotice = settingsStatus === "error" || settingsStatus === "invalid";
  return (
    <>
      {showSettingsNotice ? (
        <View
          style={[
            styles.noticeBox,
            { backgroundColor: theme.colors.surface1, borderColor: theme.colors.statusWarning },
          ]}
        >
          <Icon name="AlertCircle" size={14} color={theme.colors.statusWarning} />
          <Text style={[mutedStyle, { flex: 1 }]}>{t("sidebar.settingsUnavailable")}</Text>
        </View>
      ) : null}
      {failedHostLabels.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.refreshA11y")}
          onPress={onRefresh}
          style={[
            styles.noticeBox,
            { backgroundColor: theme.colors.surface1, borderColor: theme.colors.statusWarning },
          ]}
        >
          <Icon name="AlertCircle" size={14} color={theme.colors.statusWarning} />
          <Text style={[mutedStyle, { flex: 1 }]}>
            {t("sidebar.projectKeysUnavailable", { hosts: failedHostLabels.join(", ") })}
          </Text>
          <Icon name="RefreshCw" size={12} color={theme.colors.foregroundMuted} />
        </Pressable>
      ) : null}
      {pluginHostError ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.refreshA11y")}
          onPress={onRefresh}
          style={[
            styles.noticeBox,
            { backgroundColor: theme.colors.surface1, borderColor: theme.colors.statusWarning },
          ]}
        >
          <Icon name="AlertCircle" size={14} color={theme.colors.statusWarning} />
          <Text style={[mutedStyle, { flex: 1 }]}>{t("sidebar.pluginHostUnavailable")}</Text>
          <Icon name="RefreshCw" size={12} color={theme.colors.foregroundMuted} />
        </Pressable>
      ) : null}
    </>
  );
}

function SidebarToolbar({
  collections,
  standaloneCount,
  collectionDisplayLabels,
  effectiveFilter,
  showBackground,
  searchQuery,
  theme,
  t,
  onSelectFilter,
  onChangeSearch,
  onRefresh,
  onNewCollection,
}: {
  collections: readonly LogicalCollection[];
  standaloneCount: number;
  collectionDisplayLabels: ReadonlyMap<string, string>;
  effectiveFilter: string | null;
  showBackground: boolean;
  searchQuery: string;
  theme: PluginSidebarViewProps["theme"];
  t: ContextMenuBuildActions["t"];
  onSelectFilter(filter: string | null): void;
  onChangeSearch(text: string): void;
  onRefresh(): void;
  onNewCollection(): void;
}) {
  const fontSize = (theme.fontSize?.sm ?? 12) - 1;
  const chipStyle = (active: boolean) => [
    styles.chip,
    {
      backgroundColor: active ? theme.colors.surface2 : theme.colors.surface1,
      borderColor: active ? theme.colors.accent : theme.colors.border,
    },
  ];
  const labelColor = (active: boolean) =>
    active ? theme.colors.foreground : theme.colors.foregroundMuted;

  return (
    <View style={[styles.toolbar, { borderBottomColor: theme.colors.border }]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipsContent}
      >
        <Pressable
          accessibilityRole="button"
          onPress={() => onSelectFilter(null)}
          style={chipStyle(effectiveFilter === null)}
        >
          <Text style={{ color: labelColor(effectiveFilter === null), fontSize }}>
            {t("common.all")}
          </Text>
        </Pressable>
        {collections.map((collection) => {
          const active = effectiveFilter === collection.id;
          const displayLabel = collectionDisplayLabels.get(collection.id) ?? collection.displayName;
          const collectionKeys = new Set<string>();
          for (const p of collection.topLevelPlacements) {
            collectionKeys.add(projectBindingKey(p.hostId, p.projectId));
          }
          for (const sub of collection.subProjects) {
            for (const p of sub.placements) {
              collectionKeys.add(projectBindingKey(p.hostId, p.projectId));
            }
          }
          return (
            <Pressable
              key={collection.id}
              accessibilityRole="button"
              onPress={() => onSelectFilter(active ? null : collection.id)}
              style={chipStyle(active)}
            >
              <Icon
                name={collection.icon || "FolderKanban"}
                size={12}
                color={resolveCollectionColor(collection.color, labelColor(active))}
              />
              <Text numberOfLines={1} style={{ color: labelColor(active), fontSize, maxWidth: 160 }}>
                {displayLabel}
              </Text>
              <GroupStatusDot
                projectKeys={collectionKeys}
                showBackground={showBackground}
                theme={theme}
                size={6}
              />
            </Pressable>
          );
        })}
        {standaloneCount > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              onSelectFilter(effectiveFilter === STANDALONE_FILTER_ID ? null : STANDALONE_FILTER_ID)
            }
            style={chipStyle(effectiveFilter === STANDALONE_FILTER_ID)}
          >
            <Text style={{ color: labelColor(effectiveFilter === STANDALONE_FILTER_ID), fontSize }}>
              {t("common.standalone")}
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>

      <View style={styles.searchRow}>
        <View
          style={[
            styles.searchInputBox,
            { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
          ]}
        >
          <Icon name="Search" size={13} color={theme.colors.foregroundMuted} />
          <TextInput
            value={searchQuery}
            onChangeText={onChangeSearch}
            placeholder={t("sidebar.filterPlaceholder")}
            placeholderTextColor={theme.colors.foregroundMuted}
            style={[
              styles.searchInput,
              { color: theme.colors.foreground, fontSize: theme.fontSize?.sm ?? 12 },
            ]}
          />
          {searchQuery ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("common.clearFilter")}
              onPress={() => onChangeSearch("")}
            >
              <Icon name="X" size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.refreshA11y")}
          onPress={onRefresh}
          style={[
            styles.toolbarBtn,
            { borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 },
          ]}
        >
          <Icon name="RefreshCw" size={13} color={theme.colors.foregroundMuted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sidebar.newCollectionA11y")}
          onPress={onNewCollection}
          style={[
            styles.toolbarBtn,
            { borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 },
          ]}
        >
          <Icon name="FolderPlus" size={13} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
    </View>
  );
}

function SidebarSectionHeader({
  title,
  collapsed,
  iconColor,
  sectionTitleStyle,
  onToggle,
}: {
  title: string;
  collapsed: boolean;
  iconColor: string;
  sectionTitleStyle: { color: string; fontSize: number; fontWeight: "600" };
  onToggle(): void;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onToggle} style={styles.sectionHeader}>
      <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} size={12} color={iconColor} />
      <Text style={sectionTitleStyle}>{title}</Text>
    </Pressable>
  );
}

function SidebarPinnedSection({
  workspaces,
  collapsed,
  hostsById,
  showHostBadge,
  view,
  sectionTitleStyle,
  title,
  onToggle,
  onOpenContextMenu,
}: {
  workspaces: readonly WorkspaceRef[];
  collapsed: boolean;
  hostsById: ReadonlyMap<string, { label: string }>;
  showHostBadge: boolean;
  view: PluginSidebarViewProps;
  sectionTitleStyle: { color: string; fontSize: number; fontWeight: "600" };
  title: string;
  onToggle(): void;
  onOpenContextMenu: OpenWorkspaceMenuFn;
}) {
  if (workspaces.length === 0) return null;
  return (
    <View style={styles.section}>
      <SidebarSectionHeader
        title={title}
        collapsed={collapsed}
        iconColor={view.theme.colors.foregroundMuted}
        sectionTitleStyle={sectionTitleStyle}
        onToggle={onToggle}
      />
      {!collapsed
        ? workspaces.map((wsRef) => (
            <WorkspaceRow
              key={wsRef.key}
              reference={wsRef}
              view={view}
              indent={12}
              hostLabel={hostsById.get(wsRef.hostId)?.label ?? wsRef.hostId}
              showHostBadge={showHostBadge}
              showProjectName
              onOpenContextMenu={onOpenContextMenu}
            />
          ))
        : null}
    </View>
  );
}

function SidebarNoProjectSection({
  workspaces,
  collapsed,
  hostsById,
  showHostBadge,
  view,
  sectionTitleStyle,
  title,
  onToggle,
  onOpenContextMenu,
}: {
  workspaces: readonly WorkspaceRef[];
  collapsed: boolean;
  hostsById: ReadonlyMap<string, { label: string }>;
  showHostBadge: boolean;
  view: PluginSidebarViewProps;
  sectionTitleStyle: { color: string; fontSize: number; fontWeight: "600" };
  title: string;
  onToggle(): void;
  onOpenContextMenu: OpenWorkspaceMenuFn;
}) {
  if (workspaces.length === 0) return null;
  return (
    <View style={styles.section}>
      <SidebarSectionHeader
        title={title}
        collapsed={collapsed}
        iconColor={view.theme.colors.foregroundMuted}
        sectionTitleStyle={sectionTitleStyle}
        onToggle={onToggle}
      />
      {!collapsed
        ? workspaces.map((wsRef) => (
            <WorkspaceRow
              key={wsRef.key}
              reference={wsRef}
              view={view}
              indent={16}
              hostLabel={hostsById.get(wsRef.hostId)?.label ?? wsRef.hostId}
              showHostBadge={showHostBadge}
              onOpenContextMenu={onOpenContextMenu}
            />
          ))
        : null}
    </View>
  );
}

function SidebarStandaloneSection({
  visible,
  projects,
  collapsed,
  collapsedSubProjects,
  expandedDiscoveredDirs,
  collapsedDiscoveredDirs,
  projectRefsByKey,
  hostsById,
  activeHostId,
  scanCache,
  workspaceSort,
  showBackground,
  showEmptyProjects,
  showHostBadge,
  searchQuery,
  view,
  sectionTitleStyle,
  title,
  onToggleSection,
  onToggleSubProject,
  onToggleDiscoveredDir,
  onCreate,
  onCreateAtDiscoveredDir,
  onOpenProjectContextMenu,
  onOpenDiscoveredContextMenu,
  onOpenWorkspaceContextMenu,
}: {
  visible: boolean;
  projects: ReturnType<typeof buildProjectCollections>["standaloneProjects"];
  collapsed: boolean;
  collapsedSubProjects: ReadonlySet<string>;
  expandedDiscoveredDirs: ReadonlySet<string>;
  collapsedDiscoveredDirs: ReadonlySet<string>;
  projectRefsByKey: ReturnType<typeof useAggregatedProjects>["projectRefsByKey"];
  hostsById: ReturnType<typeof useAggregatedProjects>["hostsById"];
  activeHostId: string | null;
  scanCache: ReturnType<typeof useSubReposCache>;
  workspaceSort: typeof DEFAULT_COLLECTIONS_CONFIG.workspaceSort;
  showBackground: boolean;
  showEmptyProjects: boolean;
  showHostBadge: boolean;
  searchQuery: string;
  view: PluginSidebarViewProps;
  sectionTitleStyle: { color: string; fontSize: number; fontWeight: "600" };
  title: string;
  onToggleSection(): void;
  onToggleSubProject(id: string): void;
  onToggleDiscoveredDir(path: string, currentlyExpanded: boolean): void;
  onCreate(placements: readonly HostProjectRecord[], label: string): void;
  onCreateAtDiscoveredDir(target: DiscoveredDirTarget): void;
  onOpenProjectContextMenu(target: ProjectContextMenuTarget, anchor: ContextMenuPosition | null): void;
  onOpenDiscoveredContextMenu(target: DiscoveredDirTarget, anchor: ContextMenuPosition | null): void;
  onOpenWorkspaceContextMenu: OpenWorkspaceMenuFn;
}) {
  if (!visible || projects.length === 0) return null;
  return (
    <View style={styles.section}>
      <SidebarSectionHeader
        title={title}
        collapsed={collapsed}
        iconColor={view.theme.colors.foregroundMuted}
        sectionTitleStyle={sectionTitleStyle}
        onToggle={onToggleSection}
      />
      {!collapsed
        ? projects.map((project) => (
            <ProjectBranch
              key={project.id}
              project={project}
              projectRefsByKey={projectRefsByKey}
              hostsById={hostsById}
              activeHostId={activeHostId}
              view={view}
              collapsed={searchQuery.trim().length > 0 ? false : collapsedSubProjects.has(project.id)}
              indentLevel="standalone"
              expandedDiscoveredDirs={expandedDiscoveredDirs}
              collapsedDiscoveredDirs={collapsedDiscoveredDirs}
              scanCache={scanCache}
              workspaceSort={workspaceSort}
              showBackground={showBackground}
              showEmptyProjects={showEmptyProjects}
              showHostBadge={showHostBadge}
              searchQuery={searchQuery}
              onToggleCollapse={onToggleSubProject}
              onToggleDiscoveredDir={onToggleDiscoveredDir}
              onCreate={onCreate}
              onCreateAtDiscoveredDir={onCreateAtDiscoveredDir}
              onOpenProjectContextMenu={onOpenProjectContextMenu}
              onOpenDiscoveredContextMenu={onOpenDiscoveredContextMenu}
              onOpenWorkspaceContextMenu={onOpenWorkspaceContextMenu}
            />
          ))
        : null}
    </View>
  );
}

function resolveEffectiveFilter(
  activeFilter: string | null,
  collections: readonly LogicalCollection[],
): string | null {
  if (!activeFilter) return null;
  if (activeFilter === STANDALONE_FILTER_ID) return STANDALONE_FILTER_ID;
  return collections.some((c) => c.id === activeFilter) ? activeFilter : null;
}

function selectVisibleCollections(
  effectiveFilter: string | null,
  collections: readonly LogicalCollection[],
): readonly LogicalCollection[] {
  if (effectiveFilter === STANDALONE_FILTER_ID) return [];
  if (effectiveFilter) return collections.filter((c) => c.id === effectiveFilter);
  return collections;
}

function isSidebarEmpty(
  visibleCollectionsCount: number,
  showStandalone: boolean,
  standaloneCount: number,
  noProjectCount: number,
): boolean {
  if (visibleCollectionsCount > 0 || noProjectCount > 0) return false;
  return !showStandalone || standaloneCount === 0;
}

function resolveSidebarConfig(
  hostSettings: ReturnType<typeof useSettings<typeof collectionsConfig.schema>>,
  viewSettings: ReturnType<typeof useSettings<typeof sidebarViewState.schema>>,
) {
  const readyHostSettings = hostSettings.status === "ready" ? hostSettings : null;
  const config = readyHostSettings ? readyHostSettings.values : DEFAULT_COLLECTIONS_CONFIG;
  const localState =
    viewSettings.status === "ready" ? viewSettings.values : DEFAULT_SIDEBAR_VIEW_STATE;
  return { readyHostSettings, config, localState };
}

export interface CollectionsSidebarViewProps extends PluginSidebarViewProps {
  onSwitchDefaultSidebar?(): void;
}

export function CollectionsSidebarView(view: CollectionsSidebarViewProps) {
  const { onSwitchDefaultSidebar } = view;
  const paseo = usePaseo();
  const openFolder = useRpc(openInFileManagerRpc);
  const toast = useToast();
  const { t } = useTranslation(messages);
  const hostSettings = useSettings(collectionsConfig);
  const viewSettings = useSettings(sidebarViewState);
  const aggregated = useAggregatedProjects();
  const scanCache = useSubReposCache();
  const [searchQuery, setSearchQuery] = useState("");
  const [createTarget, setCreateTarget] = useState<CreateModalTarget | null>(null);
  const [manageState, setManageState] = useState<ManageModalState | null>(null);
  const [contextMenu, setContextMenu] = useState<ActiveContextMenu | null>(null);
  const [renameTarget, setRenameTarget] = useState<WorkspaceTarget | null>(null);
  const [labelsTarget, setLabelsTarget] = useState<WorkspaceTarget | null>(null);
  const [forceArchiveTarget, setForceArchiveTarget] = useState<ForceArchiveTarget | null>(null);
  const [exportTarget, setExportTarget] = useState<WorkspaceTarget | null>(null);
  const [transferState, setTransferState] = useState<SessionTransferModalState | null>(null);
  const [moveProjectTarget, setMoveProjectTarget] = useState<MoveProjectTarget | null>(null);
  const [projectSettingsTarget, setProjectSettingsTarget] =
    useState<ProjectSettingsModalTarget | null>(null);

  const { readyHostSettings, config, localState } = resolveSidebarConfig(hostSettings, viewSettings);

  const updateLocalState = useCallback(
    (patch: Partial<typeof DEFAULT_SIDEBAR_VIEW_STATE>) => {
      if (viewSettings.status !== "ready") return;
      void viewSettings.save({ ...viewSettings.values, ...patch }, viewSettings.revision);
    },
    [viewSettings],
  );

  const tree = useMemo(
    () => buildProjectCollections({ projects: aggregated.records, config }),
    [aggregated.records, config],
  );
  const collectionDisplayLabels = useMemo(
    () => buildCollectionDisplayLabels(tree.collections),
    [tree.collections],
  );
  const failedHostLabels = useMemo(
    () =>
      aggregated.failedHostIds.map(
        (hostId) => aggregated.hostsById.get(hostId)?.label ?? hostId,
      ),
    [aggregated.failedHostIds, aggregated.hostsById],
  );

  const showHostBadge = aggregated.hosts.length > 1;
  const activeHostId = view.active.workspace?.hostId ?? null;

  const collapsedCollections = useMemo(
    () => new Set(localState.collapsedCollections),
    [localState.collapsedCollections],
  );
  const collapsedTopLevels = useMemo(
    () => new Set(localState.collapsedTopLevels),
    [localState.collapsedTopLevels],
  );
  const collapsedSubProjects = useMemo(
    () => new Set(localState.collapsedSubProjects),
    [localState.collapsedSubProjects],
  );
  const collapsedSections = useMemo(
    () => new Set(localState.collapsedSections),
    [localState.collapsedSections],
  );
  const expandedDiscoveredDirs = useMemo(
    () => new Set(localState.expandedDiscoveredDirs),
    [localState.expandedDiscoveredDirs],
  );
  const collapsedDiscoveredDirs = useMemo(
    () => new Set(localState.collapsedDiscoveredDirs),
    [localState.collapsedDiscoveredDirs],
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const pinnedWorkspaces = useWorkspaces({
    where: (item) => {
      if (!item.pinnedAt) return false;
      if (!config.showBackground && item.background) return false;
      if (!normalizedQuery) return true;
      return [
        item.title ?? "",
        item.name,
        item.branch ?? "",
        item.projectDisplayName ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(normalizedQuery);
    },
    orderBy: (a, b) => (b.pinnedAt ?? "").localeCompare(a.pinnedAt ?? ""),
  });

  const noProjectWorkspaces = useWorkspaces({
    where: (item) => {
      if (item.project !== null) return false;
      if (item.pinnedAt) return false;
      if (!config.showBackground && item.background) return false;
      if (!normalizedQuery) return true;
      return [item.title ?? "", item.name, item.branch ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(normalizedQuery);
    },
    orderBy: (a, b) =>
      (b.lastPromptAt ?? b.createdAt ?? "").localeCompare(a.lastPromptAt ?? a.createdAt ?? ""),
  });

  const handleToggleCollection = useCallback(
    (id: string) => {
      updateLocalState({
        collapsedCollections: toggleInList(localState.collapsedCollections, id),
      });
    },
    [localState.collapsedCollections, updateLocalState],
  );

  const handleToggleTopLevel = useCallback(
    (id: string) => {
      updateLocalState({
        collapsedTopLevels: toggleInList(localState.collapsedTopLevels, id),
      });
    },
    [localState.collapsedTopLevels, updateLocalState],
  );

  const handleToggleSubProject = useCallback(
    (id: string) => {
      updateLocalState({
        collapsedSubProjects: toggleInList(localState.collapsedSubProjects, id),
      });
    },
    [localState.collapsedSubProjects, updateLocalState],
  );

  const handleToggleSection = useCallback(
    (sectionKey: string) => {
      updateLocalState({
        collapsedSections: toggleInList(localState.collapsedSections, sectionKey),
      });
    },
    [localState.collapsedSections, updateLocalState],
  );

  const handleToggleDiscoveredDir = useCallback(
    (dirPath: string, currentlyExpanded: boolean) => {
      const normalized = normalizePathForContainment(dirPath);
      if (!normalized) return;
      if (currentlyExpanded) {
        updateLocalState({
          expandedDiscoveredDirs: localState.expandedDiscoveredDirs.filter(
            (item) => item !== normalized,
          ),
          collapsedDiscoveredDirs: localState.collapsedDiscoveredDirs.includes(normalized)
            ? localState.collapsedDiscoveredDirs
            : [...localState.collapsedDiscoveredDirs, normalized],
        });
      } else {
        updateLocalState({
          collapsedDiscoveredDirs: localState.collapsedDiscoveredDirs.filter(
            (item) => item !== normalized,
          ),
          expandedDiscoveredDirs: localState.expandedDiscoveredDirs.includes(normalized)
            ? localState.expandedDiscoveredDirs
            : [...localState.expandedDiscoveredDirs, normalized],
        });
      }
    },
    [
      localState.collapsedDiscoveredDirs,
      localState.expandedDiscoveredDirs,
      updateLocalState,
    ],
  );

  const createWorkspaceDirectlyAtDir = useCallback(
    async (target: DiscoveredDirTarget) => {
      const existing = aggregated.records.find(
        (p) =>
          p.hostId === target.hostId &&
          normalizePathForContainment(p.rootPath) === normalizePathForContainment(target.path),
      );
      if (existing && existing.isHostOnline) {
        const ref = aggregated.projectRefsByKey.get(
          projectBindingKey(existing.hostId, existing.projectId),
        );
        if (ref) {
          view.navigation.openProject(ref);
          return;
        }
      }
      try {
        let client: ReturnType<typeof getPaseoClient> | typeof paseo = paseo;
        try {
          client = getPaseoClient(target.hostId);
        } catch {
          client = paseo;
        }
        const created = await client.workspaces.create({
          source: { kind: "directory", path: target.path },
        });
        toast.show(t("sidebar.createdWorkspaceToast", { name: target.name }), {
          variant: "success",
        });
        aggregated.refreshProjectKeys();
        if (created?.id) {
          view.navigation.openWorkspace({
            kind: "workspace",
            hostId: target.hostId,
            id: created.id,
            key: JSON.stringify([target.hostId, created.id]),
          });
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      }
    },
    [aggregated, paseo, t, toast, view.navigation],
  );

  const handleCreateAtDiscoveredDir = useCallback(
    (target: DiscoveredDirTarget) => {
      if (!target.isGit && target.hasChildren) {
        setCreateTarget({
          kind: "directory",
          label: target.name,
          hostId: target.hostId,
          hostLabel: target.hostLabel,
          rootPath: target.path,
          isGit: target.isGit,
        });
        return;
      }
      void createWorkspaceDirectlyAtDir(target);
    },
    [createWorkspaceDirectlyAtDir],
  );

  const handleCreateFromPlacements = useCallback(
    (placements: readonly HostProjectRecord[], label: string) => {
      const online = placements.filter((p) => p.isHostOnline);
      if (online.length === 1) {
        const only = online[0]!;
        const scanEntry = scanCache.getScan(only.hostId, only.rootPath);
        const hasKnownGitChildren =
          scanEntry?.status === "ready" &&
          scanEntry.items.some((repo) => repo.isGit);
        if (hasKnownGitChildren) {
          setCreateTarget({ kind: "placements", label, placements });
          return;
        }
        const ref = aggregated.projectRefsByKey.get(
          projectBindingKey(only.hostId, only.projectId),
        );
        if (ref) {
          view.navigation.openProject(ref);
          return;
        }
      }
      setCreateTarget({ kind: "placements", label, placements });
    },
    [aggregated.projectRefsByKey, scanCache, view.navigation],
  );

  const handleCreateInCollection = useCallback((collection: LogicalCollection) => {
    setCreateTarget({ kind: "collection", collection });
  }, []);

  const handleEditCollection = useCallback((collection: LogicalCollection) => {
    setManageState({ mode: "edit", collection });
  }, []);

  const handleOpenCollectionContextMenu = useCallback(
    (collection: LogicalCollection, anchor: ContextMenuPosition | null) => {
      setContextMenu({ kind: "collection", collection, anchor });
    },
    [],
  );

  const handleOpenProjectContextMenu = useCallback(
    (target: ProjectContextMenuTarget, anchor: ContextMenuPosition | null) => {
      setContextMenu({ kind: "project", target, anchor });
    },
    [],
  );

  const handleOpenDiscoveredContextMenu = useCallback(
    (target: DiscoveredDirTarget, anchor: ContextMenuPosition | null) => {
      setContextMenu({ kind: "discovered", target, anchor });
    },
    [],
  );

  const handleOpenWorkspaceContextMenu = useCallback(
    (
      reference: WorkspaceRef,
      snapshot: WorkspaceMenuSnapshot,
      anchor: ContextMenuPosition | null,
    ) => {
      setContextMenu({ kind: "workspace", target: { reference, snapshot }, anchor });
    },
    [],
  );

  const handleCopyText = useCallback(
    async (text: string, message: string) => {
      try {
        await copyText(text);
        toast.show(message, { variant: "success" });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      }
    },
    [toast],
  );

  const handleOpenFolder = useCallback(
    async (folderPath: string) => {
      try {
        await openFolder({ path: folderPath });
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : t("sidebar.openFolderFailed"),
        );
      }
    },
    [openFolder, t, toast],
  );

  const handleArchiveWorkspace = useCallback(
    async (target: WorkspaceTarget) => {
      try {
        const result = await paseo.workspaces.ref(target.reference).archive();
        if (result.archivedAt) {
          toast.show(t("sidebar.archivedToast"), { variant: "success" });
          return;
        }
        const warnings =
          result.warnings && result.warnings.length > 0
            ? result.warnings.map((w) => w.message)
            : [result.error ?? t("sidebar.archiveBlockedDefault")];
        setForceArchiveTarget({
          reference: target.reference,
          title: target.snapshot.title,
          warnings,
        });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      }
    },
    [paseo.workspaces, t, toast],
  );

  const handleTogglePin = useCallback(
    async (target: WorkspaceTarget) => {
      try {
        await paseo.workspaces.ref(target.reference).setPinned(!target.snapshot.pinned);
        toast.show(
          target.snapshot.pinned ? t("sidebar.unpinnedToast") : t("sidebar.pinnedToast"),
          { variant: "success" },
        );
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      }
    },
    [paseo.workspaces, t, toast],
  );

  const handleRefresh = useCallback(() => {
    aggregated.refreshProjectKeys();
    scanCache.clearAll();
    toast.show(t("sidebar.refreshedToast"), { variant: "info" });
  }, [aggregated, scanCache, t, toast]);

  const handleSetCollectionChildrenCollapsed = useCallback(
    (collection: LogicalCollection, collapse: boolean) => {
      const subIds = new Set(collection.subProjects.map((s) => s.id));
      const nextTopLevels = collapse
        ? Array.from(new Set([...localState.collapsedTopLevels, collection.id]))
        : localState.collapsedTopLevels.filter((id) => id !== collection.id);
      const nextSubs = collapse
        ? Array.from(new Set([...localState.collapsedSubProjects, ...subIds]))
        : localState.collapsedSubProjects.filter((id) => !subIds.has(id));
      updateLocalState({
        collapsedTopLevels: nextTopLevels,
        collapsedSubProjects: nextSubs,
        collapsedCollections: collapse
          ? localState.collapsedCollections
          : localState.collapsedCollections.filter((id) => id !== collection.id),
      });
    },
    [
      localState.collapsedCollections,
      localState.collapsedSubProjects,
      localState.collapsedTopLevels,
      updateLocalState,
    ],
  );

  const handleRemoveOrUngroupCollection = useCallback(
    async (collection: LogicalCollection) => {
      if (!readyHostSettings) {
        toast.error(t("sidebar.hostSettingsUnavailable"));
        return;
      }
      if (collection.isExplicit && collection.configId) {
        const nextCollections = readyHostSettings.values.collections.filter(
          (entry) => entry.id !== collection.configId,
        );
        const ok = await readyHostSettings.save(
          { ...readyHostSettings.values, collections: nextCollections },
          readyHostSettings.revision,
        );
        if (ok) {
          toast.show(t("sidebar.deletedOverrideToast"), { variant: "success" });
        } else {
          toast.error(readyHostSettings.saveError ?? t("sidebar.deleteOverrideFailed"));
          void readyHostSettings.reload();
        }
        return;
      }
      const keysToExclude = collection.topLevelPlacements.map((p) =>
        projectBindingKey(p.hostId, p.projectId),
      );
      if (keysToExclude.length === 0) return;
      const ok = await readyHostSettings.save(
        {
          ...readyHostSettings.values,
          excludedAutoRootKeys: Array.from(
            new Set([...readyHostSettings.values.excludedAutoRootKeys, ...keysToExclude]),
          ),
        },
        readyHostSettings.revision,
      );
      if (ok) {
        toast.show(t("sidebar.ungroupedToast"), { variant: "success" });
      } else {
        toast.error(readyHostSettings.saveError ?? t("sidebar.ungroupFailed"));
        void readyHostSettings.reload();
      }
    },
    [readyHostSettings, t, toast],
  );

  const contextMenuModel = useMemo(
    () =>
      buildContextMenuModel(contextMenu, {
        activeHostId,
        t,
        handleCopyText,
        handleOpenFolder,
        handleTogglePin,
        handleArchiveWorkspace,
        handleCreateFromPlacements,
        handleCreateInCollection,
        handleEditCollection,
        handleSetCollectionChildrenCollapsed,
        handleRemoveOrUngroupCollection,
        createWorkspaceDirectlyAtDir,
        setCreateTarget,
        setRenameTarget,
        setLabelsTarget,
        setExportTarget,
        setTransferState,
        setMoveProjectTarget,
        setProjectSettingsTarget,
        onSwitchDefaultSidebar,
      }),
    [
      activeHostId,
      contextMenu,
      createWorkspaceDirectlyAtDir,
      handleArchiveWorkspace,
      handleCopyText,
      handleCreateFromPlacements,
      handleCreateInCollection,
      handleEditCollection,
      handleOpenFolder,
      handleRemoveOrUngroupCollection,
      handleSetCollectionChildrenCollapsed,
      handleTogglePin,
      onSwitchDefaultSidebar,
      t,
    ],
  );
  const exportMeta = useMemo(
    () => resolveExportMeta(exportTarget, aggregated),
    [aggregated, exportTarget],
  );

  const effectiveFilter = useMemo(
    () => resolveEffectiveFilter(localState.activeFilter, tree.collections),
    [localState.activeFilter, tree.collections],
  );

  const visibleCollections = useMemo(
    () => selectVisibleCollections(effectiveFilter, tree.collections),
    [effectiveFilter, tree.collections],
  );

  const showStandalone =
    effectiveFilter === null || effectiveFilter === STANDALONE_FILTER_ID;
  const showEmptyState = isSidebarEmpty(
    visibleCollections.length,
    showStandalone,
    tree.standaloneProjects.length,
    noProjectWorkspaces.length,
  );

  const sectionTitleStyle = useMemo(
    () => ({
      color: view.theme.colors.foregroundMuted,
      fontSize: (view.theme.fontSize?.sm ?? 12) - 1,
      fontWeight: "600" as const,
    }),
    [view.theme.colors.foregroundMuted, view.theme.fontSize?.sm],
  );
  const mutedStyle = useMemo(
    () => ({
      color: view.theme.colors.foregroundMuted,
      fontSize: view.theme.fontSize?.sm ?? 12,
    }),
    [view.theme.colors.foregroundMuted, view.theme.fontSize?.sm],
  );

  if (hostSettings.status === "loading") {
    return (
      <View style={[styles.root, { justifyContent: "center", alignItems: "center", padding: 16 }]}>
        <Text style={mutedStyle}>{t("settings.loading")}</Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <ProjectSnapshotFallbacks
        refs={aggregated.missingFallbackRefs}
        onMeta={aggregated.onFallbackMeta}
      />

      <SidebarToolbar
        collections={tree.collections}
        standaloneCount={tree.standaloneProjects.length}
        collectionDisplayLabels={collectionDisplayLabels}
        effectiveFilter={effectiveFilter}
        showBackground={config.showBackground}
        searchQuery={searchQuery}
        theme={view.theme}
        t={t}
        onSelectFilter={(activeFilter) => updateLocalState({ activeFilter })}
        onChangeSearch={setSearchQuery}
        onRefresh={handleRefresh}
        onNewCollection={() => setManageState({ mode: "create" })}
      />

      <ScrollView style={styles.listScroll} contentContainerStyle={styles.listContent}>
        <SidebarNoticeBoxes
          settingsStatus={hostSettings.status}
          failedHostLabels={failedHostLabels}
          pluginHostError={scanCache.pluginHostError}
          theme={view.theme}
          mutedStyle={mutedStyle}
          t={t}
          onRefresh={handleRefresh}
        />

        <SidebarPinnedSection
          workspaces={pinnedWorkspaces}
          collapsed={collapsedSections.has("pinned")}
          hostsById={aggregated.hostsById}
          showHostBadge={showHostBadge}
          view={view}
          sectionTitleStyle={sectionTitleStyle}
          title={t("sidebar.pinnedSection")}
          onToggle={() => handleToggleSection("pinned")}
          onOpenContextMenu={handleOpenWorkspaceContextMenu}
        />

        {visibleCollections.map((collection) => (
          <CollectionSection
            key={collection.id}
            collection={collection}
            displayLabel={collectionDisplayLabels.get(collection.id) ?? collection.displayName}
            projectRefsByKey={aggregated.projectRefsByKey}
            hostsById={aggregated.hostsById}
            activeHostId={activeHostId}
            view={view}
            collapsed={collapsedCollections.has(collection.id)}
            topLevelCollapsed={collapsedTopLevels.has(collection.id)}
            collapsedSubProjects={collapsedSubProjects}
            expandedDiscoveredDirs={expandedDiscoveredDirs}
            collapsedDiscoveredDirs={collapsedDiscoveredDirs}
            scanCache={scanCache}
            workspaceSort={config.workspaceSort}
            showBackground={config.showBackground}
            showEmptyProjects={config.showEmptyProjects}
            showEmptyTopLevel={config.showEmptyTopLevel}
            showHostBadge={showHostBadge}
            searchQuery={searchQuery}
            onToggleCollection={handleToggleCollection}
            onToggleTopLevel={handleToggleTopLevel}
            onToggleSubProject={handleToggleSubProject}
            onToggleDiscoveredDir={handleToggleDiscoveredDir}
            onCreateInCollection={handleCreateInCollection}
            onCreateFromPlacements={handleCreateFromPlacements}
            onCreateAtDiscoveredDir={handleCreateAtDiscoveredDir}
            onEditCollection={handleEditCollection}
            onOpenCollectionContextMenu={handleOpenCollectionContextMenu}
            onOpenProjectContextMenu={handleOpenProjectContextMenu}
            onOpenDiscoveredContextMenu={handleOpenDiscoveredContextMenu}
            onOpenWorkspaceContextMenu={handleOpenWorkspaceContextMenu}
          />
        ))}

        <SidebarStandaloneSection
          visible={showStandalone}
          projects={tree.standaloneProjects}
          collapsed={collapsedSections.has("standalone")}
          collapsedSubProjects={collapsedSubProjects}
          expandedDiscoveredDirs={expandedDiscoveredDirs}
          collapsedDiscoveredDirs={collapsedDiscoveredDirs}
          projectRefsByKey={aggregated.projectRefsByKey}
          hostsById={aggregated.hostsById}
          activeHostId={activeHostId}
          scanCache={scanCache}
          workspaceSort={config.workspaceSort}
          showBackground={config.showBackground}
          showEmptyProjects={config.showEmptyProjects}
          showHostBadge={showHostBadge}
          searchQuery={searchQuery}
          view={view}
          sectionTitleStyle={sectionTitleStyle}
          title={t("sidebar.standaloneSection")}
          onToggleSection={() => handleToggleSection("standalone")}
          onToggleSubProject={handleToggleSubProject}
          onToggleDiscoveredDir={handleToggleDiscoveredDir}
          onCreate={handleCreateFromPlacements}
          onCreateAtDiscoveredDir={handleCreateAtDiscoveredDir}
          onOpenProjectContextMenu={handleOpenProjectContextMenu}
          onOpenDiscoveredContextMenu={handleOpenDiscoveredContextMenu}
          onOpenWorkspaceContextMenu={handleOpenWorkspaceContextMenu}
        />

        <SidebarNoProjectSection
          workspaces={effectiveFilter === null ? noProjectWorkspaces : []}
          collapsed={collapsedSections.has("no-project")}
          hostsById={aggregated.hostsById}
          showHostBadge={showHostBadge}
          view={view}
          sectionTitleStyle={sectionTitleStyle}
          title={t("sidebar.noProjectSection")}
          onToggle={() => handleToggleSection("no-project")}
          onOpenContextMenu={handleOpenWorkspaceContextMenu}
        />

        {showEmptyState ? (
          <View style={styles.emptyBox}>
            <Text style={mutedStyle}>{t("sidebar.emptyHint")}</Text>
          </View>
        ) : null}
      </ScrollView>

      <FloatingContextMenu
        open={contextMenu !== null}
        title={contextMenuModel.title}
        anchor={contextMenu?.anchor ?? null}
        items={contextMenuModel.items}
        theme={view.theme}
        layout={view.layout}
        onClose={() => setContextMenu(null)}
      />
      <CreateModal
        target={createTarget}
        allProjects={aggregated.records}
        projectRefsByKey={aggregated.projectRefsByKey}
        activeHostId={activeHostId}
        scanCache={scanCache}
        view={view}
        onCreated={aggregated.refreshProjectKeys}
        onClose={() => setCreateTarget(null)}
      />
      <ManageCollectionModal
        state={manageState}
        settings={readyHostSettings}
        allProjects={aggregated.records}
        theme={view.theme}
        onClose={() => setManageState(null)}
      />
      <WorkspaceRenameModal
        target={renameTarget}
        theme={view.theme}
        onClose={() => setRenameTarget(null)}
      />
      <WorkspaceLabelsModal
        target={labelsTarget}
        theme={view.theme}
        onClose={() => setLabelsTarget(null)}
      />
      <WorkspaceForceArchiveModal
        target={forceArchiveTarget}
        theme={view.theme}
        onClose={() => setForceArchiveTarget(null)}
      />
      <ExportSessionModal
        target={exportTarget}
        hostLabel={exportMeta.hostLabel}
        projectName={exportMeta.projectName}
        theme={view.theme}
        onClose={() => setExportTarget(null)}
      />
      <SessionTransferModal
        state={transferState}
        allProjects={aggregated.records}
        hostsById={aggregated.hostsById}
        view={view}
        onClose={() => setTransferState(null)}
        onArchiveWarnings={(reference, title, warnings) =>
          setForceArchiveTarget({ reference, title, warnings })
        }
      />
      <MoveProjectToCollectionModal
        target={moveProjectTarget}
        tree={tree}
        settings={readyHostSettings}
        theme={view.theme}
        onCreateNewCollection={(project) =>
          setManageState({ mode: "create", initialExtraProject: project })
        }
        onClose={() => setMoveProjectTarget(null)}
      />
      <ProjectSettingsModal
        target={projectSettingsTarget}
        theme={view.theme}
        onClose={() => setProjectSettingsTarget(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    minHeight: 0,
  },
  toolbar: {
    paddingTop: 6,
    paddingBottom: 8,
    gap: 6,
    borderBottomWidth: 1,
  },
  chipsContent: {
    paddingHorizontal: 8,
    gap: 6,
    flexDirection: "row",
    alignItems: "center",
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
  },
  searchInputBox: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    height: 28,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 0,
  },
  toolbarBtn: {
    width: 28,
    height: 28,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  listScroll: {
    flex: 1,
  },
  listContent: {
    paddingTop: 6,
    paddingBottom: 20,
    gap: 2,
  },
  noticeBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginHorizontal: 8,
    marginBottom: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
  },
  section: {
    marginTop: 8,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  emptyBox: {
    paddingHorizontal: 14,
    paddingVertical: 18,
  },
});
