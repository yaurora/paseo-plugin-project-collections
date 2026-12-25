import { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  usePaseo,
  useRpc,
  type PluginSidebarViewProps,
  type ProjectRef,
} from "@getpaseo/plugin/client";
import { Icon, Modal, ProjectIcon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import {
  projectBindingKey,
  type HostProjectRecord,
  type LogicalCollection,
} from "../shared/aggregate";
import { scanSubReposRpc, type ScannedSubRepo } from "../shared/rpc";

export type CreateModalTarget =
  | { kind: "collection"; collection: LogicalCollection }
  | { kind: "placements"; label: string; placements: readonly HostProjectRecord[] };

interface HostPickerStep {
  label: string;
  placements: readonly HostProjectRecord[];
}

export function CreateModal({
  target,
  projectRefsByKey,
  activeHostId,
  view,
  onCreated,
  onClose,
}: {
  target: CreateModalTarget | null;
  projectRefsByKey: ReadonlyMap<string, ProjectRef>;
  activeHostId: string | null;
  view: PluginSidebarViewProps;
  onCreated?(): void;
  onClose(): void;
}) {
  const paseo = usePaseo();
  const scanSubRepos = useRpc(scanSubReposRpc);
  const toast = useToast();
  const [hostStep, setHostStep] = useState<HostPickerStep | null>(null);
  const [scanning, setScanning] = useState(false);
  const [creatingPath, setCreatingPath] = useState<string | null>(null);
  const [scannedRepos, setScannedRepos] = useState<ScannedSubRepo[] | null>(null);

  const resetAndClose = useCallback(() => {
    setHostStep(null);
    setScanning(false);
    setCreatingPath(null);
    setScannedRepos(null);
    onClose();
  }, [onClose]);

  const openProjectPlacement = useCallback(
    (placement: HostProjectRecord) => {
      const ref = projectRefsByKey.get(projectBindingKey(placement.hostId, placement.projectId));
      if (!ref) {
        toast.error("Project reference is unavailable");
        return;
      }
      resetAndClose();
      view.navigation.openProject(ref);
    },
    [projectRefsByKey, resetAndClose, toast, view.navigation],
  );

  const selectPlacements = useCallback(
    (placements: readonly HostProjectRecord[], label: string) => {
      const online = placements.filter((p) => p.isHostOnline);
      if (online.length === 0) {
        toast.error(`No online host currently has "${label}" available`);
        return;
      }
      if (online.length === 1) {
        openProjectPlacement(online[0]!);
        return;
      }
      setHostStep({ label, placements: online });
    },
    [openProjectPlacement, toast],
  );

  const handleScanLocal = useCallback(async () => {
    if (!target || target.kind !== "collection" || scanning) return;
    const candidate =
      target.collection.topLevelPlacements.find((p) => p.isHostOnline && p.hostId === activeHostId) ??
      target.collection.topLevelPlacements.find((p) => p.isHostOnline) ??
      target.collection.topLevelPlacements[0];
    if (!candidate) {
      toast.error("No top-level directory is bound to this collection");
      return;
    }
    setScanning(true);
    try {
      const result = await scanSubRepos({ rootPath: candidate.rootPath });
      setScannedRepos(result.subRepos);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setScanning(false);
    }
  }, [activeHostId, scanSubRepos, scanning, target, toast]);

  const handleCreateScannedRepo = useCallback(
    async (repo: ScannedSubRepo) => {
      if (creatingPath) return;
      setCreatingPath(repo.path);
      try {
        await paseo.workspaces.create({
          source: { kind: "directory", path: repo.path },
        });
        toast.show(`Created workspace for ${repo.name}`, { variant: "success" });
        onCreated?.();
        resetAndClose();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      } finally {
        setCreatingPath(null);
      }
    },
    [creatingPath, onCreated, paseo.workspaces, resetAndClose, toast],
  );

  const registeredRemotes = useMemo(() => {
    const set = new Set<string>();
    if (target?.kind === "collection") {
      for (const remote of target.collection.childRemoteKeys) set.add(remote);
    }
    return set;
  }, [target]);

  const unregisteredRepos = useMemo(() => {
    if (!scannedRepos || target?.kind !== "collection") return [];
    const registeredPaths = new Set(
      target.collection.subProjects.flatMap((sub) => sub.placements.map((p) => p.rootPath)),
    );
    return scannedRepos.filter((repo) => {
      if (registeredPaths.has(repo.path)) return false;
      if (repo.remoteKey && registeredRemotes.has(repo.remoteKey)) return false;
      return true;
    });
  }, [registeredRemotes, scannedRepos, target]);

  const activeHostStep: HostPickerStep | null =
    hostStep ??
    (target?.kind === "placements"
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

  const modalTitle = activeHostStep
    ? `Choose host for ${activeHostStep.label}`
    : target?.kind === "collection"
      ? `New session · ${target.collection.displayName}`
      : "New session";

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
              <Text style={subStyle}>Back to targets</Text>
            </Pressable>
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
                          {isCurrentHost ? " (active)" : ""}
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
                <Text style={subStyle}>No online host currently has this project available.</Text>
              )
            ) : target?.kind === "collection" ? (
              <>
                <Text style={sectionStyle}>TOP-LEVEL (CROSS-REPO)</Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={target.collection.topLevelPlacements.every((p) => !p.isHostOnline)}
                  onPress={() =>
                    selectPlacements(target.collection.topLevelPlacements, "Top-level")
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
                    <Text style={titleStyle}>{target.collection.displayName} (Top-level)</Text>
                    <Text style={subStyle}>
                      {target.collection.topLevelPlacements.filter((p) => p.isHostOnline).length > 0
                        ? `Available on ${target.collection.topLevelPlacements
                            .filter((p) => p.isHostOnline)
                            .map((p) => p.hostLabel)
                            .join(", ")}`
                        : "No online host has the top-level directory registered"}
                    </Text>
                  </View>
                </Pressable>

                <Text style={sectionStyle}>SUB-PROJECTS</Text>
                {target.collection.subProjects.length === 0 ? (
                  <Text style={subStyle}>No registered sub-projects yet.</Text>
                ) : (
                  target.collection.subProjects.map((sub) => {
                    const onlinePlacements = sub.placements.filter((p) => p.isHostOnline);
                    const ref = onlinePlacements[0]
                      ? projectRefsByKey.get(
                          projectBindingKey(
                            onlinePlacements[0].hostId,
                            onlinePlacements[0].projectId,
                          ),
                        )
                      : null;
                    return (
                      <Pressable
                        key={sub.id}
                        accessibilityRole="button"
                        disabled={onlinePlacements.length === 0}
                        onPress={() => selectPlacements(sub.placements, sub.displayName)}
                        style={[cardStyle, onlinePlacements.length === 0 ? styles.disabled : undefined]}
                      >
                        {ref ? (
                          <ProjectIcon project={ref} size={15} displayName={sub.displayName} />
                        ) : (
                          <Icon name="Folder" size={15} color={view.theme.colors.foregroundMuted} />
                        )}
                        <View style={styles.optionText}>
                          <Text style={titleStyle}>{sub.displayName}</Text>
                          <Text numberOfLines={1} style={subStyle}>
                            {onlinePlacements.length > 0
                              ? onlinePlacements.map((p) => p.hostLabel).join(", ")
                              : "Host offline"}
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })
                )}

                {target.collection.topLevelPlacements.length > 0 ? (
                  <>
                    <Text style={sectionStyle}>DISCOVER UNREGISTERED SUB-REPOS</Text>
                    <Pressable
                      accessibilityRole="button"
                      disabled={scanning}
                      onPress={() => void handleScanLocal()}
                      style={cardStyle}
                    >
                      <Icon name="RefreshCw" size={14} color={view.theme.colors.foreground} />
                      <Text style={titleStyle}>
                        {scanning ? "Scanning top-level directory…" : "Scan daemon top-level folder"}
                      </Text>
                    </Pressable>
                    {scannedRepos !== null && unregisteredRepos.length === 0 ? (
                      <Text style={subStyle}>No unregistered subdirectories found.</Text>
                    ) : null}
                    {unregisteredRepos.map((repo) => (
                      <Pressable
                        key={repo.path}
                        accessibilityRole="button"
                        disabled={creatingPath !== null}
                        onPress={() => void handleCreateScannedRepo(repo)}
                        style={cardStyle}
                      >
                        <Icon
                          name={repo.isGit ? "FolderPlus" : "Folder"}
                          size={15}
                          color={view.theme.colors.foregroundMuted}
                        />
                        <View style={styles.optionText}>
                          <Text style={titleStyle}>
                            {repo.name}
                            {repo.isGit ? " (git)" : ""}
                          </Text>
                          <Text numberOfLines={1} style={subStyle}>
                            {repo.remoteKey ?? repo.path}
                          </Text>
                        </View>
                      </Pressable>
                    ))}
                  </>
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
    maxHeight: 460,
  },
  backRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 6,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    gap: 8,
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
  disabled: {
    opacity: 0.45,
  },
});
