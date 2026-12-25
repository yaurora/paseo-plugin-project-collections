import { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  useSettings,
  useWorkspaces,
  type PluginSidebarViewProps,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import {
  buildProjectCollections,
  projectBindingKey,
  type HostProjectRecord,
  type LogicalCollection,
} from "../shared/aggregate";
import {
  collectionsConfig,
  DEFAULT_COLLECTIONS_CONFIG,
  DEFAULT_SIDEBAR_VIEW_STATE,
  sidebarViewState,
  STANDALONE_FILTER_ID,
} from "../shared/settings";
import { CollectionSection } from "./collection-section";
import { resolveCollectionColor } from "./colors";
import { CreateModal, type CreateModalTarget } from "./create-modal";
import { ManageCollectionModal, type ManageModalState } from "./manage-modal";
import { ProjectBranch } from "./project-branch";
import { GroupStatusDot } from "./status-dot";
import { ProjectSnapshotFallbacks, useAggregatedProjects } from "./use-project-keys";
import {
  WorkspaceActionModal,
  WorkspaceRow,
  type WorkspaceActionTarget,
} from "./workspace-row";

function toggleInList(list: readonly string[], id: string): string[] {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
}

export function CollectionsSidebarView(view: PluginSidebarViewProps) {
  const toast = useToast();
  const hostSettings = useSettings(collectionsConfig);
  const viewSettings = useSettings(sidebarViewState);
  const aggregated = useAggregatedProjects();
  const [searchQuery, setSearchQuery] = useState("");
  const [createTarget, setCreateTarget] = useState<CreateModalTarget | null>(null);
  const [manageState, setManageState] = useState<ManageModalState | null>(null);
  const [workspaceAction, setWorkspaceAction] = useState<WorkspaceActionTarget | null>(null);

  const config =
    hostSettings.status === "ready" ? hostSettings.values : DEFAULT_COLLECTIONS_CONFIG;
  const readyHostSettings = hostSettings.status === "ready" ? hostSettings : null;
  const localState =
    viewSettings.status === "ready" ? viewSettings.values : DEFAULT_SIDEBAR_VIEW_STATE;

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
    orderBy: (a, b) => (b.lastPromptAt ?? b.createdAt ?? "").localeCompare(a.lastPromptAt ?? a.createdAt ?? ""),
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

  const handleCreateFromPlacements = useCallback(
    (placements: readonly HostProjectRecord[], label: string) => {
      const online = placements.filter((p) => p.isHostOnline);
      if (online.length === 1) {
        const ref = aggregated.projectRefsByKey.get(
          projectBindingKey(online[0]!.hostId, online[0]!.projectId),
        );
        if (ref) {
          view.navigation.openProject(ref);
          return;
        }
      }
      setCreateTarget({ kind: "placements", label, placements });
    },
    [aggregated.projectRefsByKey, view.navigation],
  );

  const handleCreateInCollection = useCallback((collection: LogicalCollection) => {
    setCreateTarget({ kind: "collection", collection });
  }, []);

  const handleEditCollection = useCallback((collection: LogicalCollection) => {
    setManageState({ mode: "edit", collection });
  }, []);

  const handleOpenWorkspaceActions = useCallback(
    (reference: WorkspaceRef, snapshot: { title: string; pinned: boolean }) => {
      setWorkspaceAction({ reference, ...snapshot });
    },
    [],
  );

  const handleRefresh = useCallback(() => {
    aggregated.refreshProjectKeys();
    toast.show("Refreshed project fingerprints", { variant: "info" });
  }, [aggregated, toast]);

  const effectiveFilter = useMemo(() => {
    if (!localState.activeFilter) return null;
    if (localState.activeFilter === STANDALONE_FILTER_ID) return STANDALONE_FILTER_ID;
    return tree.collections.some((c) => c.id === localState.activeFilter)
      ? localState.activeFilter
      : null;
  }, [localState.activeFilter, tree.collections]);

  const visibleCollections = useMemo(() => {
    if (effectiveFilter === STANDALONE_FILTER_ID) return [];
    if (effectiveFilter) return tree.collections.filter((c) => c.id === effectiveFilter);
    return tree.collections;
  }, [effectiveFilter, tree.collections]);

  const showStandalone =
    effectiveFilter === null || effectiveFilter === STANDALONE_FILTER_ID;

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

  const chipStyle = useCallback(
    (active: boolean) => [
      styles.chip,
      {
        backgroundColor: active ? view.theme.colors.surface2 : view.theme.colors.surface1,
        borderColor: active ? view.theme.colors.accent : view.theme.colors.border,
      },
    ],
    [view.theme.colors.accent, view.theme.colors.border, view.theme.colors.surface1, view.theme.colors.surface2],
  );

  return (
    <View style={styles.root}>
      <ProjectSnapshotFallbacks
        refs={aggregated.missingFallbackRefs}
        onMeta={aggregated.onFallbackMeta}
      />

      <View
        style={[
          styles.toolbar,
          { borderBottomColor: view.theme.colors.border },
        ]}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsContent}
        >
          <Pressable
            accessibilityRole="button"
            onPress={() => updateLocalState({ activeFilter: null })}
            style={chipStyle(effectiveFilter === null)}
          >
            <Text
              style={{
                color:
                  effectiveFilter === null
                    ? view.theme.colors.foreground
                    : view.theme.colors.foregroundMuted,
                fontSize: (view.theme.fontSize?.sm ?? 12) - 1,
              }}
            >
              All
            </Text>
          </Pressable>
          {tree.collections.map((collection) => {
            const active = effectiveFilter === collection.id;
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
                onPress={() =>
                  updateLocalState({ activeFilter: active ? null : collection.id })
                }
                style={chipStyle(active)}
              >
                <Icon
                  name={collection.icon || "FolderKanban"}
                  size={12}
                  color={resolveCollectionColor(
                    collection.color,
                    active ? view.theme.colors.foreground : view.theme.colors.foregroundMuted,
                  )}
                />
                <Text
                  numberOfLines={1}
                  style={{
                    color: active
                      ? view.theme.colors.foreground
                      : view.theme.colors.foregroundMuted,
                    fontSize: (view.theme.fontSize?.sm ?? 12) - 1,
                    maxWidth: 110,
                  }}
                >
                  {collection.displayName}
                </Text>
                <GroupStatusDot
                  projectKeys={collectionKeys}
                  showBackground={config.showBackground}
                  theme={view.theme}
                  size={6}
                />
              </Pressable>
            );
          })}
          {tree.standaloneProjects.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                updateLocalState({
                  activeFilter:
                    effectiveFilter === STANDALONE_FILTER_ID ? null : STANDALONE_FILTER_ID,
                })
              }
              style={chipStyle(effectiveFilter === STANDALONE_FILTER_ID)}
            >
              <Text
                style={{
                  color:
                    effectiveFilter === STANDALONE_FILTER_ID
                      ? view.theme.colors.foreground
                      : view.theme.colors.foregroundMuted,
                  fontSize: (view.theme.fontSize?.sm ?? 12) - 1,
                }}
              >
                Standalone
              </Text>
            </Pressable>
          ) : null}
        </ScrollView>

        <View style={styles.searchRow}>
          <View
            style={[
              styles.searchInputBox,
              {
                backgroundColor: view.theme.colors.surface1,
                borderColor: view.theme.colors.border,
              },
            ]}
          >
            <Icon name="Search" size={13} color={view.theme.colors.foregroundMuted} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Filter projects or workspaces…"
              placeholderTextColor={view.theme.colors.foregroundMuted}
              style={[
                styles.searchInput,
                {
                  color: view.theme.colors.foreground,
                  fontSize: view.theme.fontSize?.sm ?? 12,
                },
              ]}
            />
            {searchQuery ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear filter"
                onPress={() => setSearchQuery("")}
              >
                <Icon name="X" size={13} color={view.theme.colors.foregroundMuted} />
              </Pressable>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh project fingerprints"
            onPress={handleRefresh}
            style={[
              styles.toolbarBtn,
              { borderColor: view.theme.colors.border, backgroundColor: view.theme.colors.surface1 },
            ]}
          >
            <Icon name="RefreshCw" size={13} color={view.theme.colors.foregroundMuted} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="New collection"
            onPress={() => setManageState({ mode: "create" })}
            style={[
              styles.toolbarBtn,
              { borderColor: view.theme.colors.border, backgroundColor: view.theme.colors.surface1 },
            ]}
          >
            <Icon name="FolderPlus" size={13} color={view.theme.colors.foregroundMuted} />
          </Pressable>
        </View>
      </View>

      <ScrollView style={styles.listScroll} contentContainerStyle={styles.listContent}>
        {hostSettings.status === "error" || hostSettings.status === "invalid" ? (
          <View
            style={[
              styles.noticeBox,
              {
                backgroundColor: view.theme.colors.surface1,
                borderColor: view.theme.colors.statusWarning,
              },
            ]}
          >
            <Icon name="AlertCircle" size={14} color={view.theme.colors.statusWarning} />
            <Text style={[mutedStyle, { flex: 1 }]}>
              Host collection settings unavailable; showing auto-detected view.
            </Text>
          </View>
        ) : null}

        {pinnedWorkspaces.length > 0 ? (
          <View style={styles.section}>
            <Pressable
              accessibilityRole="button"
              onPress={() => handleToggleSection("pinned")}
              style={styles.sectionHeader}
            >
              <Icon
                name={collapsedSections.has("pinned") ? "ChevronRight" : "ChevronDown"}
                size={12}
                color={view.theme.colors.foregroundMuted}
              />
              <Text style={sectionTitleStyle}>PINNED</Text>
            </Pressable>
            {!collapsedSections.has("pinned")
              ? pinnedWorkspaces.map((wsRef) => (
                  <WorkspaceRow
                    key={wsRef.key}
                    reference={wsRef}
                    view={view}
                    indent={12}
                    hostLabel={aggregated.hostsById.get(wsRef.hostId)?.label ?? wsRef.hostId}
                    showHostBadge={showHostBadge}
                    showProjectName
                    onOpenActions={handleOpenWorkspaceActions}
                  />
                ))
              : null}
          </View>
        ) : null}

        {visibleCollections.map((collection) => (
          <CollectionSection
            key={collection.id}
            collection={collection}
            projectRefsByKey={aggregated.projectRefsByKey}
            hostsById={aggregated.hostsById}
            view={view}
            collapsed={collapsedCollections.has(collection.id)}
            topLevelCollapsed={collapsedTopLevels.has(collection.id)}
            collapsedSubProjects={collapsedSubProjects}
            workspaceSort={config.workspaceSort}
            showBackground={config.showBackground}
            showEmptyProjects={config.showEmptyProjects}
            showEmptyTopLevel={config.showEmptyTopLevel}
            showHostBadge={showHostBadge}
            searchQuery={searchQuery}
            onToggleCollection={handleToggleCollection}
            onToggleTopLevel={handleToggleTopLevel}
            onToggleSubProject={handleToggleSubProject}
            onCreateInCollection={handleCreateInCollection}
            onCreateFromPlacements={handleCreateFromPlacements}
            onEditCollection={handleEditCollection}
            onOpenWorkspaceActions={handleOpenWorkspaceActions}
          />
        ))}

        {showStandalone && tree.standaloneProjects.length > 0 ? (
          <View style={styles.section}>
            <Pressable
              accessibilityRole="button"
              onPress={() => handleToggleSection("standalone")}
              style={styles.sectionHeader}
            >
              <Icon
                name={collapsedSections.has("standalone") ? "ChevronRight" : "ChevronDown"}
                size={12}
                color={view.theme.colors.foregroundMuted}
              />
              <Text style={sectionTitleStyle}>STANDALONE PROJECTS</Text>
            </Pressable>
            {!collapsedSections.has("standalone")
              ? tree.standaloneProjects.map((project) => (
                  <ProjectBranch
                    key={project.id}
                    project={project}
                    projectRefsByKey={aggregated.projectRefsByKey}
                    hostsById={aggregated.hostsById}
                    view={view}
                    collapsed={
                      searchQuery.trim().length > 0 ? false : collapsedSubProjects.has(project.id)
                    }
                    indentLevel="standalone"
                    workspaceSort={config.workspaceSort}
                    showBackground={config.showBackground}
                    showEmptyProjects={config.showEmptyProjects}
                    showHostBadge={showHostBadge}
                    searchQuery={searchQuery}
                    onToggleCollapse={handleToggleSubProject}
                    onCreate={handleCreateFromPlacements}
                    onOpenWorkspaceActions={handleOpenWorkspaceActions}
                  />
                ))
              : null}
          </View>
        ) : null}

        {effectiveFilter === null && noProjectWorkspaces.length > 0 ? (
          <View style={styles.section}>
            <Pressable
              accessibilityRole="button"
              onPress={() => handleToggleSection("no-project")}
              style={styles.sectionHeader}
            >
              <Icon
                name={collapsedSections.has("no-project") ? "ChevronRight" : "ChevronDown"}
                size={12}
                color={view.theme.colors.foregroundMuted}
              />
              <Text style={sectionTitleStyle}>NO PROJECT</Text>
            </Pressable>
            {!collapsedSections.has("no-project")
              ? noProjectWorkspaces.map((wsRef) => (
                  <WorkspaceRow
                    key={wsRef.key}
                    reference={wsRef}
                    view={view}
                    indent={16}
                    hostLabel={aggregated.hostsById.get(wsRef.hostId)?.label ?? wsRef.hostId}
                    showHostBadge={showHostBadge}
                    onOpenActions={handleOpenWorkspaceActions}
                  />
                ))
              : null}
          </View>
        ) : null}

        {visibleCollections.length === 0 &&
        (!showStandalone || tree.standaloneProjects.length === 0) &&
        noProjectWorkspaces.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={mutedStyle}>
              Add an umbrella parent directory and its child Git repos to group them automatically.
            </Text>
          </View>
        ) : null}
      </ScrollView>

      <CreateModal
        target={createTarget}
        projectRefsByKey={aggregated.projectRefsByKey}
        activeHostId={activeHostId}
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
      <WorkspaceActionModal
        target={workspaceAction}
        theme={view.theme}
        onClose={() => setWorkspaceAction(null)}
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
