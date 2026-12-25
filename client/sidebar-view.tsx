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
        const scanEntry = scanCache.getScan(only.rootPath);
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

  const contextMenuModel = useMemo<{
    title: string;
    items: ContextMenuItemEntry[];
  }>(() => {
    if (!contextMenu) return { title: "", items: [] };

    if (contextMenu.kind === "workspace") {
      const { target } = contextMenu;
      const items: ContextMenuItemEntry[] = [];
      if (target.snapshot.directory) {
        items.push({
          kind: "item",
          id: "copy-path",
          label: t("menu.copyPath"),
          icon: "Copy",
          onSelect: () => void handleCopyText(target.snapshot.directory, t("sidebar.copiedPath")),
        });
      }
      if (target.snapshot.branch) {
        items.push({
          kind: "item",
          id: "copy-branch",
          label: t("menu.copyBranch"),
          icon: "GitBranch",
          onSelect: () => void handleCopyText(target.snapshot.branch!, t("sidebar.copiedBranch")),
        });
      }
      items.push(
        {
          kind: "item",
          id: "rename",
          label: t("menu.rename"),
          icon: "Pencil",
          onSelect: () => setRenameTarget(target),
        },
        {
          kind: "item",
          id: "pin",
          label: target.snapshot.pinned ? t("menu.unpin") : t("menu.pin"),
          icon: target.snapshot.pinned ? "PinOff" : "Pin",
          onSelect: () => void handleTogglePin(target),
        },
        {
          kind: "item",
          id: "labels",
          label: t("menu.labels"),
          icon: "Tag",
          onSelect: () => setLabelsTarget(target),
        },
      );
      if (target.snapshot.directory) {
        items.push({
          kind: "item",
          id: "open-folder",
          label: t("menu.openFileManager"),
          icon: "FolderOpen",
          onSelect: () => void handleOpenFolder(target.snapshot.directory),
        });
      }
      items.push(
        {
          kind: "item",
          id: "move-session",
          label: t("menu.moveSession"),
          icon: "ArrowRightLeft",
          onSelect: () => setTransferState({ mode: "move", target }),
        },
        {
          kind: "item",
          id: "handoff-session",
          label: t("menu.handoffSession"),
          icon: "Send",
          onSelect: () => setTransferState({ mode: "handoff", target }),
        },
        {
          kind: "item",
          id: "export-session",
          label: t("menu.exportSession"),
          icon: "Download",
          onSelect: () => setExportTarget(target),
        },
        { kind: "separator", id: "sep-archive" },
        {
          kind: "item",
          id: "archive",
          label: t("menu.archiveWorkspace"),
          icon: "Archive",
          tone: "danger",
          onSelect: () => void handleArchiveWorkspace(target),
        },
      );
      return { title: target.snapshot.title || t("common.workspaceFallback"), items };
    }

    if (contextMenu.kind === "discovered") {
      const { target } = contextMenu;
      const opensLevelPicker = !target.isGit && target.hasChildren;
      const items: ContextMenuItemEntry[] = [
        {
          kind: "item",
          id: "new-session-here",
          label: t("menu.newSessionHere"),
          icon: "Plus",
          onSelect: () => void createWorkspaceDirectlyAtDir(target),
        },
      ];
      if (target.hasChildren) {
        items.push({
          kind: "item",
          id: "new-session-level",
          label: opensLevelPicker
            ? t("menu.newSessionChooseLevel")
            : t("menu.browseSubdirs"),
          icon: "Layers",
          onSelect: () =>
            setCreateTarget({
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
        {
          kind: "item",
          id: "copy-path",
          label: t("menu.copyPath"),
          icon: "Copy",
          onSelect: () => void handleCopyText(target.path, t("sidebar.copiedFolderPath")),
        },
        {
          kind: "item",
          id: "open-folder",
          label: t("menu.openFileManager"),
          icon: "FolderOpen",
          onSelect: () => void handleOpenFolder(target.path),
        },
      );
      return { title: target.name, items };
    }

    if (contextMenu.kind === "project") {
      const { target } = contextMenu;
      const primary = pickScanPlacement(target.placements, activeHostId);
      const items: ContextMenuItemEntry[] = [
        {
          kind: "item",
          id: "new-workspace",
          label: t("menu.newWorkspace"),
          icon: "Plus",
          disabled: target.placements.every((p) => !p.isHostOnline),
          onSelect: () => handleCreateFromPlacements(target.placements, target.label),
        },
      ];
      if (primary && primary.isHostOnline) {
        items.push({
          kind: "item",
          id: "browse-levels",
          label: t("menu.newSessionChooseLevel"),
          icon: "Layers",
          onSelect: () =>
            setCreateTarget({
              kind: "directory",
              label: target.label,
              hostId: primary.hostId,
              hostLabel: primary.hostLabel,
              rootPath: primary.rootPath,
              isGit: primary.kind === "git",
            }),
        });
      }
      if (target.placements.length === 1 && primary) {
        items.push({
          kind: "item",
          id: "copy-path",
          label: t("menu.copyPath"),
          icon: "Copy",
          onSelect: () => void handleCopyText(primary.rootPath, t("sidebar.copiedProjectPath")),
        });
      } else if (target.placements.length > 1) {
        for (const placement of target.placements) {
          items.push({
            kind: "item",
            id: `copy-path:${placement.hostId}:${placement.projectId}`,
            label: t("menu.copyPathHost", { host: placement.hostLabel }),
            icon: "Copy",
            onSelect: () =>
              void handleCopyText(
                placement.rootPath,
                t("sidebar.copiedHostPath", { host: placement.hostLabel }),
              ),
          });
        }
      }
      if (primary) {
        items.push({
          kind: "item",
          id: "open-folder",
          label: t("menu.openFileManager"),
          icon: "FolderOpen",
          onSelect: () => void handleOpenFolder(primary.rootPath),
        });
      }
      if (primary) {
        items.push({
          kind: "item",
          id: "move-to-collection",
          label: t("menu.moveToCollection"),
          icon: "FolderInput",
          onSelect: () =>
            setMoveProjectTarget({ label: target.label, project: primary }),
        });
        items.push({
          kind: "item",
          id: "project-settings",
          label: t("menu.projectSettings"),
          icon: "SlidersHorizontal",
          onSelect: () =>
            setProjectSettingsTarget({ label: target.label, project: primary }),
        });
      }
      items.push(
        { kind: "separator", id: "sep-native" },
        {
          kind: "item",
          id: "open-hosts-settings",
          label: t("menu.openHostsSettings"),
          icon: "Settings",
          detail: t("common.native"),
          onSelect: () => void openExternalUrl("paseo://settings/hosts"),
        },
      );
      if (onSwitchDefaultSidebar) {
        items.push({
          kind: "item",
          id: "switch-default-sidebar",
          label: t("menu.switchDefaultSidebar"),
          icon: "PanelLeft",
          tone: "muted",
          onSelect: onSwitchDefaultSidebar,
        });
      }
      return { title: target.label, items };
    }

    const { collection } = contextMenu;
    const primaryTopLevel = pickPrimaryPlacement(collection.topLevelPlacements, activeHostId);
    const hasOnlineTopLevel = collection.topLevelPlacements.some((p) => p.isHostOnline);
    const items: ContextMenuItemEntry[] = [
      {
        kind: "item",
        id: "new-session",
        label: t("menu.newSessionCollection"),
        icon: "Plus",
        onSelect: () => handleCreateInCollection(collection),
      },
    ];
    if (hasOnlineTopLevel) {
      items.push({
        kind: "item",
        id: "new-top-level",
        label: t("menu.newTopLevelWorkspace"),
        icon: "Layers",
        onSelect: () =>
          handleCreateFromPlacements(collection.topLevelPlacements, t("common.topLevel")),
      });
    }
    if (primaryTopLevel) {
      items.push(
        {
          kind: "item",
          id: "copy-top-path",
          label: t("menu.copyTopLevelPath"),
          icon: "Copy",
          onSelect: () =>
            void handleCopyText(primaryTopLevel.rootPath, t("sidebar.copiedTopLevelPath")),
        },
        {
          kind: "item",
          id: "open-top-folder",
          label: t("menu.openTopLevelFolder"),
          icon: "FolderOpen",
          onSelect: () => void handleOpenFolder(primaryTopLevel.rootPath),
        },
      );
    }
    items.push(
      { kind: "separator", id: "sep-manage" },
      {
        kind: "item",
        id: "edit-collection",
        label: t("menu.editCollection"),
        icon: "SlidersHorizontal",
        onSelect: () => handleEditCollection(collection),
      },
      {
        kind: "item",
        id: "expand-all",
        label: t("menu.expandAllSubs"),
        icon: "ChevronDown",
        onSelect: () => handleSetCollectionChildrenCollapsed(collection, false),
      },
      {
        kind: "item",
        id: "collapse-all",
        label: t("menu.collapseAllSubs"),
        icon: "ChevronRight",
        onSelect: () => handleSetCollectionChildrenCollapsed(collection, true),
      },
      {
        kind: "item",
        id: "remove-or-ungroup",
        label: collection.isExplicit ? t("menu.deleteOverride") : t("menu.ungroupAuto"),
        icon: collection.isExplicit ? "Trash2" : "X",
        tone: "danger",
        onSelect: () => void handleRemoveOrUngroupCollection(collection),
      },
    );
    return { title: collection.displayName, items };
  }, [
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
  ]);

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
    [
      view.theme.colors.accent,
      view.theme.colors.border,
      view.theme.colors.surface1,
      view.theme.colors.surface2,
    ],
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
              {t("common.all")}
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
                {t("common.standalone")}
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
              placeholder={t("sidebar.filterPlaceholder")}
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
                accessibilityLabel={t("common.clearFilter")}
                onPress={() => setSearchQuery("")}
              >
                <Icon name="X" size={13} color={view.theme.colors.foregroundMuted} />
              </Pressable>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("sidebar.refreshA11y")}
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
            accessibilityLabel={t("sidebar.newCollectionA11y")}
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
              {t("sidebar.settingsUnavailable")}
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
              <Text style={sectionTitleStyle}>{t("sidebar.pinnedSection")}</Text>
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
                    onOpenContextMenu={handleOpenWorkspaceContextMenu}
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
              <Text style={sectionTitleStyle}>{t("sidebar.standaloneSection")}</Text>
            </Pressable>
            {!collapsedSections.has("standalone")
              ? tree.standaloneProjects.map((project) => (
                  <ProjectBranch
                    key={project.id}
                    project={project}
                    projectRefsByKey={aggregated.projectRefsByKey}
                    hostsById={aggregated.hostsById}
                    activeHostId={activeHostId}
                    view={view}
                    collapsed={
                      searchQuery.trim().length > 0 ? false : collapsedSubProjects.has(project.id)
                    }
                    indentLevel="standalone"
                    expandedDiscoveredDirs={expandedDiscoveredDirs}
                    collapsedDiscoveredDirs={collapsedDiscoveredDirs}
                    scanCache={scanCache}
                    workspaceSort={config.workspaceSort}
                    showBackground={config.showBackground}
                    showEmptyProjects={config.showEmptyProjects}
                    showHostBadge={showHostBadge}
                    searchQuery={searchQuery}
                    onToggleCollapse={handleToggleSubProject}
                    onToggleDiscoveredDir={handleToggleDiscoveredDir}
                    onCreate={handleCreateFromPlacements}
                    onCreateAtDiscoveredDir={handleCreateAtDiscoveredDir}
                    onOpenProjectContextMenu={handleOpenProjectContextMenu}
                    onOpenDiscoveredContextMenu={handleOpenDiscoveredContextMenu}
                    onOpenWorkspaceContextMenu={handleOpenWorkspaceContextMenu}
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
              <Text style={sectionTitleStyle}>{t("sidebar.noProjectSection")}</Text>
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
                    onOpenContextMenu={handleOpenWorkspaceContextMenu}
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
              {t("sidebar.emptyHint")}
            </Text>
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
        hostLabel={
          exportTarget
            ? (aggregated.hostsById.get(exportTarget.reference.hostId)?.label ??
              exportTarget.reference.hostId)
            : ""
        }
        projectName={
          exportTarget
            ? (aggregated.records.find(
                (p) =>
                  p.hostId === exportTarget.reference.hostId &&
                  p.rootPath === exportTarget.snapshot.directory,
              )?.displayName ?? null)
            : null
        }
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
