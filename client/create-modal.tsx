import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  getPaseoClient,
  usePaseo,
  useTranslation,
  type PluginSidebarViewProps,
  type ProjectRef,
} from "@getpaseo/plugin/client";
import {
  Icon,
  Modal,
  ProjectIcon,
  ScrollView,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import {
  extractRemoteKey,
  normalizePathForContainment,
  projectBindingKey,
  type HostProjectRecord,
  type LogicalCollection,
} from "../shared/aggregate";
import { sortSubRepos } from "../shared/directory-tree";
import type { ScannedSubRepo } from "../shared/rpc";
import { messages } from "./messages";
import { pickScanPlacement, type SubReposCache } from "./use-sub-repos";

export type CreateModalTarget =
  | { kind: "collection"; collection: LogicalCollection }
  | { kind: "placements"; label: string; placements: readonly HostProjectRecord[] }
  | {
      kind: "directory";
      label: string;
      hostId: string;
      hostLabel: string;
      rootPath: string;
      isGit?: boolean;
    };

interface HostPickerStep {
  label: string;
  placements: readonly HostProjectRecord[];
}

interface DrillFrame {
  label: string;
  hostId: string;
  hostLabel: string;
  rootPath: string;
  isGit: boolean;
}

export function CreateModal({
  target,
  allProjects,
  projectRefsByKey,
  activeHostId,
  scanCache,
  view,
  onCreated,
  onClose,
}: {
  target: CreateModalTarget | null;
  allProjects: readonly HostProjectRecord[];
  projectRefsByKey: ReadonlyMap<string, ProjectRef>;
  activeHostId: string | null;
  scanCache: SubReposCache;
  view: PluginSidebarViewProps;
  onCreated?(): void;
  onClose(): void;
}) {
  const paseo = usePaseo();
  const toast = useToast();
  const { t } = useTranslation(messages);
  const [hostStep, setHostStep] = useState<HostPickerStep | null>(null);
  const [drillStack, setDrillStack] = useState<DrillFrame[]>([]);
  const [filterText, setFilterText] = useState("");
  const [creatingPath, setCreatingPath] = useState<string | null>(null);

  const resetAndClose = useCallback(() => {
    setHostStep(null);
    setDrillStack([]);
    setFilterText("");
    setCreatingPath(null);
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!target) return;
    setHostStep(null);
    setDrillStack([]);
    setFilterText("");
    setCreatingPath(null);
  }, [target]);

  const registeredByHostPath = useMemo(() => {
    const map = new Map<string, HostProjectRecord>();
    for (const p of allProjects) {
      const key = `${p.hostId}\0${normalizePathForContainment(p.rootPath)}`;
      map.set(key, p);
    }
    return map;
  }, [allProjects]);

  const findRegisteredAt = useCallback(
    (hostId: string, dirPath: string): HostProjectRecord | null => {
      return (
        registeredByHostPath.get(`${hostId}\0${normalizePathForContainment(dirPath)}`) ?? null
      );
    },
    [registeredByHostPath],
  );

  const openProjectPlacement = useCallback(
    (placement: HostProjectRecord) => {
      const ref = projectRefsByKey.get(projectBindingKey(placement.hostId, placement.projectId));
      if (!ref) {
        toast.error(t("create.projectRefUnavailable"));
        return;
      }
      resetAndClose();
      view.navigation.openProject(ref);
    },
    [projectRefsByKey, resetAndClose, t, toast, view.navigation],
  );

  const selectPlacements = useCallback(
    (placements: readonly HostProjectRecord[], label: string) => {
      const online = placements.filter((p) => p.isHostOnline);
      if (online.length === 0) {
        toast.error(t("create.noOnlineHostForLabel", { label }));
        return;
      }
      if (online.length === 1) {
        openProjectPlacement(online[0]!);
        return;
      }
      setHostStep({ label, placements: online });
    },
    [openProjectPlacement, t, toast],
  );

  const createOrOpenDirectory = useCallback(
    async (input: { hostId: string; path: string; name: string }) => {
      const registered = findRegisteredAt(input.hostId, input.path);
      if (registered && registered.isHostOnline) {
        const ref = projectRefsByKey.get(
          projectBindingKey(registered.hostId, registered.projectId),
        );
        if (ref) {
          resetAndClose();
          view.navigation.openProject(ref);
          return;
        }
      }

      if (creatingPath) return;
      setCreatingPath(input.path);
      try {
        let client: ReturnType<typeof getPaseoClient> | typeof paseo = paseo;
        try {
          client = getPaseoClient(input.hostId);
        } catch {
          client = paseo;
        }
        const created = await client.workspaces.create({
          source: { kind: "directory", path: input.path },
        });
        toast.show(t("sidebar.createdWorkspaceToast", { name: input.name }), {
          variant: "success",
        });
        onCreated?.();
        resetAndClose();
        if (created?.id) {
          view.navigation.openWorkspace({
            kind: "workspace",
            hostId: input.hostId,
            id: created.id,
            key: JSON.stringify([input.hostId, created.id]),
          });
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      } finally {
        setCreatingPath(null);
      }
    },
    [creatingPath, findRegisteredAt, onCreated, paseo, projectRefsByKey, resetAndClose, t, toast, view.navigation],
  );

  const rootScanFrame = useMemo<DrillFrame | null>(() => {
    if (!target) return null;
    if (target.kind === "directory") {
      return {
        label: target.label,
        hostId: target.hostId,
        hostLabel: target.hostLabel,
        rootPath: target.rootPath,
        isGit: Boolean(target.isGit),
      };
    }
    if (target.kind === "collection") {
      const candidate = pickScanPlacement(target.collection.topLevelPlacements, activeHostId);
      if (!candidate || !candidate.isHostOnline) return null;
      return {
        label: target.collection.displayName,
        hostId: candidate.hostId,
        hostLabel: candidate.hostLabel,
        rootPath: candidate.rootPath,
        isGit: candidate.kind === "git",
      };
    }
    const online = target.placements.filter((p) => p.isHostOnline);
    if (online.length === 1) {
      const only = online[0]!;
      return {
        label: target.label,
        hostId: only.hostId,
        hostLabel: only.hostLabel,
        rootPath: only.rootPath,
        isGit: only.kind === "git",
      };
    }
    return null;
  }, [activeHostId, target]);

  const currentDrillFrame =
    drillStack.length > 0 ? drillStack[drillStack.length - 1]! : null;
  const activeScanFrame = currentDrillFrame ?? rootScanFrame;

  const isAtCollectionRoot = target?.kind === "collection" && drillStack.length === 0;
  const isHostSelectionMode =
    hostStep !== null ||
    (target?.kind === "placements" &&
      drillStack.length === 0 &&
      target.placements.filter((p) => p.isHostOnline).length > 1);

  useEffect(() => {
    if (!target || isHostSelectionMode || !activeScanFrame) return;
    scanCache.ensureScan(activeScanFrame.rootPath);
  }, [activeScanFrame, isHostSelectionMode, scanCache, target]);

  const activeScanEntry = activeScanFrame ? scanCache.getScan(activeScanFrame.rootPath) : null;

  const registeredPathsAtCollectionRoot = useMemo(() => {
    const set = new Set<string>();
    if (target?.kind === "collection") {
      for (const p of target.collection.topLevelPlacements) {
        set.add(normalizePathForContainment(p.rootPath));
      }
      for (const sub of target.collection.subProjects) {
        for (const p of sub.placements) {
          set.add(normalizePathForContainment(p.rootPath));
        }
      }
    }
    return set;
  }, [target]);

  const registeredRemotesAtCollectionRoot = useMemo(() => {
    const set = new Set<string>();
    if (target?.kind === "collection") {
      for (const remote of target.collection.childRemoteKeys) {
        const normalized = extractRemoteKey(remote);
        if (normalized) set.add(normalized);
      }
    }
    return set;
  }, [target]);

  const normalizedFilter = filterText.trim().toLowerCase();

  const visibleSubProjects = useMemo(() => {
    if (!isAtCollectionRoot || target?.kind !== "collection") return [];
    if (!normalizedFilter) return target.collection.subProjects;
    return target.collection.subProjects.filter((sub) =>
      sub.displayName.toLowerCase().includes(normalizedFilter),
    );
  }, [isAtCollectionRoot, normalizedFilter, target]);

  const { discoveredGitRepos } = useMemo(() => {
    if (!activeScanEntry || activeScanEntry.status !== "ready") {
      return { discoveredGitRepos: [] as ScannedSubRepo[] };
    }
    const filtered = activeScanEntry.items.filter((repo) => {
      if (!repo.isGit) return false;
      if (isAtCollectionRoot) {
        if (registeredPathsAtCollectionRoot.has(normalizePathForContainment(repo.path))) {
          return false;
        }
        const normalizedRemote = extractRemoteKey(repo.remoteKey);
        if (normalizedRemote && registeredRemotesAtCollectionRoot.has(normalizedRemote)) {
          return false;
        }
      }
      if (!normalizedFilter) return true;
      return repo.name.toLowerCase().includes(normalizedFilter);
    });
    return {
      discoveredGitRepos: sortSubRepos(filtered),
    };
  }, [
    activeScanEntry,
    isAtCollectionRoot,
    normalizedFilter,
    registeredPathsAtCollectionRoot,
    registeredRemotesAtCollectionRoot,
  ]);

  const totalItemsCount =
    visibleSubProjects.length +
    (activeScanEntry?.status === "ready" ? activeScanEntry.items.length : 0);

  const handleDrillInto = useCallback(
    (frame: DrillFrame) => {
      setFilterText("");
      setDrillStack((current) => [...current, frame]);
    },
    [],
  );

  const handleJumpBreadcrumb = useCallback((index: number) => {
    setFilterText("");
    if (index < 0) {
      setDrillStack([]);
      return;
    }
    setDrillStack((current) => current.slice(0, index + 1));
  }, []);

  const handleRefreshScan = useCallback(() => {
    if (!activeScanFrame) return;
    void scanCache.refreshScan(activeScanFrame.rootPath);
  }, [activeScanFrame, scanCache]);

  const activeHostStep: HostPickerStep | null =
    hostStep ??
    (target?.kind === "placements" &&
    drillStack.length === 0 &&
    target.placements.filter((p) => p.isHostOnline).length > 1
      ? { label: target.label, placements: target.placements.filter((p) => p.isHostOnline) }
      : null);

  const titleStyle = useMemo(
    () => ({
      color: view.theme.colors.foreground,
      fontSize: view.theme.fontSize?.base ?? 14,
      fontWeight: "500" as const,
    }),
    [view.theme.colors.foreground, view.theme.fontSize?.base],
  );
  const subStyle = useMemo(
    () => ({
      color: view.theme.colors.foregroundMuted,
      fontSize: view.theme.fontSize?.sm ?? 12,
    }),
    [view.theme.colors.foregroundMuted, view.theme.fontSize?.sm],
  );
  const sectionStyle = useMemo(
    () => ({
      color: view.theme.colors.foregroundMuted,
      fontSize: (view.theme.fontSize?.sm ?? 12) - 1,
      fontWeight: "600" as const,
      marginTop: 8,
      marginBottom: 4,
    }),
    [view.theme.colors.foregroundMuted, view.theme.fontSize?.sm],
  );
  const cardStyle = useMemo(
    () => [
      styles.optionRow,
      {
        backgroundColor: view.theme.colors.surface1,
        borderColor: view.theme.colors.border,
      },
    ],
    [view.theme.colors.border, view.theme.colors.surface1],
  );

  const rootTitle =
    target?.kind === "collection"
      ? target.collection.displayName
      : (target?.label ?? t("create.title"));

  const modalTitle = activeHostStep
    ? t("create.chooseHost", { label: activeHostStep.label })
    : currentDrillFrame
      ? t("create.titleWithName", { name: currentDrillFrame.label })
      : t("create.titleWithName", { name: rootTitle });

  const renderDiscoveredRow = (repo: ScannedSubRepo) => {
    const busy = creatingPath === repo.path;
    const isBusyAny = creatingPath !== null;
    return (
      <View key={normalizePathForContainment(repo.path)} style={styles.splitRow}>
        <Pressable
          accessibilityRole="button"
          disabled={isBusyAny}
          onPress={() => {
            if (!activeScanFrame) return;
            void createOrOpenDirectory({
              hostId: activeScanFrame.hostId,
              path: repo.path,
              name: repo.name,
            });
          }}
          style={[cardStyle, styles.splitPrimary, isBusyAny ? styles.disabled : undefined]}
        >
          <Icon
            name={repo.isGit ? "GitBranch" : "Folder"}
            size={15}
            color={repo.isGit ? view.theme.colors.accent : view.theme.colors.foregroundMuted}
          />
          <View style={styles.optionText}>
            <Text numberOfLines={1} style={titleStyle}>
              {repo.name}
              {busy ? "…" : ""}
            </Text>
            <Text numberOfLines={1} style={subStyle}>
              {repo.remoteKey ?? repo.path}
            </Text>
          </View>
          {repo.isGit ? (
            <Text
              style={[
                styles.badge,
                {
                  color: view.theme.colors.foregroundMuted,
                  borderColor: view.theme.colors.border,
                },
              ]}
            >
              git
            </Text>
          ) : null}
        </Pressable>
        {repo.hasChildren && activeScanFrame ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("create.browseInsideA11y", { name: repo.name })}
            disabled={isBusyAny}
            onPress={() =>
              handleDrillInto({
                label: repo.name,
                hostId: activeScanFrame.hostId,
                hostLabel: activeScanFrame.hostLabel,
                rootPath: repo.path,
                isGit: repo.isGit,
              })
            }
            style={[
              styles.drillBtn,
              {
                backgroundColor: view.theme.colors.surface1,
                borderColor: view.theme.colors.border,
              },
            ]}
          >
            <Icon name="ChevronRight" size={14} color={view.theme.colors.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>
    );
  };

  return (
    <Modal
      title={modalTitle}
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) resetAndClose();
      }}
    >
      <Modal.Content scrollable={false}>
        <View style={styles.container}>
          {hostStep ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setHostStep(null)}
              style={styles.backRow}
            >
              <Icon name="ChevronLeft" size={13} color={view.theme.colors.foregroundMuted} />
              <Text style={subStyle}>{t("create.backToTargets")}</Text>
            </Pressable>
          ) : drillStack.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.breadcrumbs}
            >
              <Pressable
                accessibilityRole="button"
                onPress={() => handleJumpBreadcrumb(-1)}
                style={styles.breadcrumbItem}
              >
                <Icon name="ChevronLeft" size={13} color={view.theme.colors.foregroundMuted} />
                <Text style={subStyle}>{rootTitle}</Text>
              </Pressable>
              {drillStack.map((frame, index) => {
                const isLast = index === drillStack.length - 1;
                return (
                  <View key={`${frame.rootPath}:${index}`} style={styles.breadcrumbItem}>
                    <Text style={subStyle}>/</Text>
                    <Pressable
                      accessibilityRole="button"
                      disabled={isLast}
                      onPress={() => handleJumpBreadcrumb(index)}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          subStyle,
                          isLast
                            ? { color: view.theme.colors.foreground, fontWeight: "600" }
                            : undefined,
                        ]}
                      >
                        {frame.label}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </ScrollView>
          ) : null}

          {!activeHostStep && totalItemsCount > 6 ? (
            <View style={styles.filterRow}>
              <View
                style={[
                  styles.filterBox,
                  {
                    backgroundColor: view.theme.colors.surface1,
                    borderColor: view.theme.colors.border,
                  },
                ]}
              >
                <Icon name="Search" size={13} color={view.theme.colors.foregroundMuted} />
                <TextInput
                  value={filterText}
                  onChangeText={setFilterText}
                  placeholder={t("create.filterPlaceholder")}
                  placeholderTextColor={view.theme.colors.foregroundMuted}
                  style={[
                    styles.filterInput,
                    {
                      color: view.theme.colors.foreground,
                      fontSize: view.theme.fontSize?.sm ?? 12,
                    },
                  ]}
                />
                {filterText ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("common.clearFilter")}
                    onPress={() => setFilterText("")}
                  >
                    <Icon name="X" size={13} color={view.theme.colors.foregroundMuted} />
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : null}

          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
            {activeHostStep ? (
              activeHostStep.placements.length > 0 ? (
                activeHostStep.placements.map((placement) => {
                  const isCurrentHost = placement.hostId === activeHostId;
                  return (
                    <Pressable
                      key={projectBindingKey(placement.hostId, placement.projectId)}
                      accessibilityRole="button"
                      onPress={() => openProjectPlacement(placement)}
                      style={[
                        cardStyle,
                        isCurrentHost ? { borderColor: view.theme.colors.accent } : undefined,
                      ]}
                    >
                      <Icon name="Server" size={15} color={view.theme.colors.foreground} />
                      <View style={styles.optionText}>
                        <Text style={titleStyle}>
                          {placement.hostLabel}
                          {isCurrentHost ? t("common.activeSuffix") : ""}
                        </Text>
                        <Text numberOfLines={1} style={subStyle}>
                          {placement.rootPath}
                        </Text>
                      </View>
                      <Icon
                        name="ChevronRight"
                        size={14}
                        color={view.theme.colors.foregroundMuted}
                      />
                    </Pressable>
                  );
                })
              ) : (
                <Text style={subStyle}>{t("create.noOnlineHost")}</Text>
              )
            ) : currentDrillFrame ? (
              <>
                <Text style={sectionStyle}>{t("create.thisLevel")}</Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={creatingPath !== null}
                  onPress={() =>
                    void createOrOpenDirectory({
                      hostId: currentDrillFrame.hostId,
                      path: currentDrillFrame.rootPath,
                      name: currentDrillFrame.label,
                    })
                  }
                  style={[cardStyle, { borderColor: view.theme.colors.accent }]}
                >
                  <Icon
                    name={currentDrillFrame.isGit ? "GitBranch" : "Layers"}
                    size={15}
                    color={view.theme.colors.accent}
                  />
                  <View style={styles.optionText}>
                    <Text style={titleStyle}>{currentDrillFrame.label}</Text>
                    <Text numberOfLines={1} style={subStyle}>
                      {currentDrillFrame.rootPath}
                    </Text>
                  </View>
                </Pressable>
              </>
            ) : target?.kind === "collection" ? (
              <>
                <Text style={sectionStyle}>{t("create.topLevelCrossRepo")}</Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={target.collection.topLevelPlacements.every((p) => !p.isHostOnline)}
                  onPress={() =>
                    selectPlacements(target.collection.topLevelPlacements, t("common.topLevel"))
                  }
                  style={[
                    cardStyle,
                    target.collection.topLevelPlacements.every((p) => !p.isHostOnline)
                      ? styles.disabled
                      : undefined,
                  ]}
                >
                  <Icon name="Layers" size={15} color={view.theme.colors.accent} />
                  <View style={styles.optionText}>
                    <Text style={titleStyle}>
                      {target.collection.displayName} ({t("common.topLevel")})
                    </Text>
                    <Text style={subStyle}>
                      {target.collection.topLevelPlacements.filter((p) => p.isHostOnline).length > 0
                        ? t("create.availableOn", {
                            hosts: target.collection.topLevelPlacements
                              .filter((p) => p.isHostOnline)
                              .map((p) => p.hostLabel)
                              .join(", "),
                          })
                        : t("create.noTopLevelOnline")}
                    </Text>
                  </View>
                </Pressable>

                {visibleSubProjects.length > 0 ? (
                  <>
                    <Text style={sectionStyle}>{t("create.subProjects")}</Text>
                    {visibleSubProjects.map((sub) => {
                      const onlinePlacements = sub.placements.filter((p) => p.isHostOnline);
                      const primaryOnline = pickScanPlacement(onlinePlacements, activeHostId);
                      const ref = onlinePlacements[0]
                        ? projectRefsByKey.get(
                            projectBindingKey(
                              onlinePlacements[0].hostId,
                              onlinePlacements[0].projectId,
                            ),
                          )
                        : null;
                      return (
                        <View key={sub.id} style={styles.splitRow}>
                          <Pressable
                            accessibilityRole="button"
                            disabled={onlinePlacements.length === 0}
                            onPress={() => selectPlacements(sub.placements, sub.displayName)}
                            style={[
                              cardStyle,
                              styles.splitPrimary,
                              onlinePlacements.length === 0 ? styles.disabled : undefined,
                            ]}
                          >
                            {ref ? (
                              <ProjectIcon project={ref} size={15} displayName={sub.displayName} />
                            ) : (
                              <Icon
                                name="Folder"
                                size={15}
                                color={view.theme.colors.foregroundMuted}
                              />
                            )}
                            <View style={styles.optionText}>
                              <Text style={titleStyle}>{sub.displayName}</Text>
                              <Text numberOfLines={1} style={subStyle}>
                                {onlinePlacements.length > 0
                                  ? onlinePlacements.map((p) => p.hostLabel).join(", ")
                                  : t("common.hostOffline")}
                              </Text>
                            </View>
                          </Pressable>
                          {primaryOnline ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={t("create.browseInsideA11y", {
                                name: sub.displayName,
                              })}
                              onPress={() =>
                                handleDrillInto({
                                  label: sub.displayName,
                                  hostId: primaryOnline.hostId,
                                  hostLabel: primaryOnline.hostLabel,
                                  rootPath: primaryOnline.rootPath,
                                  isGit: primaryOnline.kind === "git",
                                })
                              }
                              style={[
                                styles.drillBtn,
                                {
                                  backgroundColor: view.theme.colors.surface1,
                                  borderColor: view.theme.colors.border,
                                },
                              ]}
                            >
                              <Icon
                                name="ChevronRight"
                                size={14}
                                color={view.theme.colors.foregroundMuted}
                              />
                            </Pressable>
                          ) : null}
                        </View>
                      );
                    })}
                  </>
                ) : null}
              </>
            ) : target?.kind === "directory" ? (
              <>
                <Text style={sectionStyle}>{t("create.topLevel")}</Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={creatingPath !== null}
                  onPress={() =>
                    void createOrOpenDirectory({
                      hostId: target.hostId,
                      path: target.rootPath,
                      name: target.label,
                    })
                  }
                  style={[cardStyle, { borderColor: view.theme.colors.accent }]}
                >
                  <Icon
                    name={target.isGit ? "GitBranch" : "Layers"}
                    size={15}
                    color={view.theme.colors.accent}
                  />
                  <View style={styles.optionText}>
                    <Text style={titleStyle}>
                      {target.label} ({t("common.topLevel")})
                    </Text>
                    <Text numberOfLines={1} style={subStyle}>
                      {target.rootPath}
                    </Text>
                  </View>
                </Pressable>
              </>
            ) : target?.kind === "placements" && activeScanFrame ? (
              <>
                <Text style={sectionStyle}>{t("create.topLevel")}</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => selectPlacements(target.placements, target.label)}
                  style={[cardStyle, { borderColor: view.theme.colors.accent }]}
                >
                  <Icon
                    name={activeScanFrame.isGit ? "GitBranch" : "Layers"}
                    size={15}
                    color={view.theme.colors.accent}
                  />
                  <View style={styles.optionText}>
                    <Text style={titleStyle}>
                      {target.label} ({t("common.topLevel")})
                    </Text>
                    <Text numberOfLines={1} style={subStyle}>
                      {activeScanFrame.rootPath}
                    </Text>
                  </View>
                </Pressable>
              </>
            ) : null}

            {!activeHostStep && activeScanFrame ? (
              <>
                {activeScanEntry?.status === "loading" ? (
                  <Text style={[subStyle, styles.statusText]}>{t("create.scanning")}</Text>
                ) : activeScanEntry?.status === "error" ? (
                  <View style={styles.statusRow}>
                    <Text style={[subStyle, { flex: 1 }]}>
                      {t("create.scanFailed", { error: activeScanEntry.error ?? "" })}
                    </Text>
                    <Pressable accessibilityRole="button" onPress={handleRefreshScan}>
                      <Icon name="RefreshCw" size={13} color={view.theme.colors.foregroundMuted} />
                    </Pressable>
                  </View>
                ) : null}

                {discoveredGitRepos.length > 0 ? (
                  <>
                    <View style={styles.sectionHeaderRow}>
                      <Text style={sectionStyle}>
                        {isAtCollectionRoot
                          ? t("create.discoveredGitRepos")
                          : t("create.gitRepositories")}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("create.refreshScanA11y")}
                        onPress={handleRefreshScan}
                        hitSlop={6}
                      >
                        <Icon
                          name="RefreshCw"
                          size={12}
                          color={view.theme.colors.foregroundMuted}
                        />
                      </Pressable>
                    </View>
                    {discoveredGitRepos.map(renderDiscoveredRow)}
                  </>
                ) : null}

                {activeScanEntry?.status === "ready" &&
                discoveredGitRepos.length === 0 &&
                visibleSubProjects.length === 0 &&
                normalizedFilter ? (
                  <Text style={subStyle}>{t("create.noMatches")}</Text>
                ) : null}
              </>
            ) : null}
          </ScrollView>
        </View>
      </Modal.Content>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 0,
    maxHeight: 500,
  },
  backRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 6,
  },
  breadcrumbs: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 6,
  },
  breadcrumbItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  filterRow: {
    paddingHorizontal: 16,
    paddingTop: 6,
  },
  filterBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    height: 30,
  },
  filterInput: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 0,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    gap: 8,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  splitRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 6,
  },
  splitPrimary: {
    flex: 1,
    minWidth: 0,
  },
  drillBtn: {
    width: 34,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  optionText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  badge: {
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
    fontSize: 10,
    overflow: "hidden",
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 4,
  },
  statusText: {
    paddingVertical: 4,
  },
  disabled: {
    opacity: 0.45,
  },
});
