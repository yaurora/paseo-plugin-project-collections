import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRpc, type PluginHostProps, type SettingsState } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import {
  extractRemoteKey,
  projectBindingKey,
  type HostProjectRecord,
  type LogicalCollection,
} from "../shared/aggregate";
import { scanSubReposRpc, type ScannedSubRepo } from "../shared/rpc";
import {
  PRESET_COLLECTION_COLORS,
  PRESET_COLLECTION_ICONS,
  type CollectionConfigEntry,
  type collectionsConfig,
  type RootBinding,
} from "../shared/settings";

type CollectionsSettings = Extract<
  SettingsState<typeof collectionsConfig.schema>,
  { status: "ready" }
>;

export interface ManageModalState {
  mode: "create" | "edit";
  /** Pre-populated when editing an explicit or auto-clustered collection. */
  collection?: LogicalCollection;
  /** Pre-populated when adding a standalone project into a new collection override. */
  initialExtraProject?: HostProjectRecord;
}

function makeCollectionId(): string {
  return `col_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function draftFromCollection(collection?: LogicalCollection): CollectionConfigEntry {
  if (!collection) {
    return {
      id: makeCollectionId(),
      name: "",
      icon: "FolderKanban",
      color: "blue",
      rootBindings: [],
      childRemoteKeys: [],
      extraProjectKeys: [],
      excludedProjectKeys: [],
    };
  }
  const bindings: RootBinding[] = collection.topLevelPlacements.map((p) => ({
    hostId: p.hostId,
    projectId: p.projectId,
    lastKnownName: p.displayName,
    lastKnownRootPath: p.rootPath,
  }));
  const extraKeys = collection.subProjects.flatMap((sub) => {
    if (sub.remoteKey) return [sub.remoteKey];
    return sub.placements.map((p) => projectBindingKey(p.hostId, p.projectId));
  });
  return {
    id: collection.configId ?? makeCollectionId(),
    name: collection.displayName,
    icon: collection.icon || "FolderKanban",
    color: collection.color,
    rootBindings: bindings,
    childRemoteKeys: [...collection.childRemoteKeys],
    extraProjectKeys: collection.isExplicit ? [] : Array.from(new Set(extraKeys)),
    excludedProjectKeys: [],
  };
}

export function ManageCollectionModal({
  state,
  settings,
  allProjects,
  theme,
  onClose,
}: {
  state: ManageModalState | null;
  settings: CollectionsSettings | null;
  allProjects: readonly HostProjectRecord[];
  theme: PluginHostProps["theme"];
  onClose(): void;
}) {
  const toast = useToast();
  const scanSubRepos = useRpc(scanSubReposRpc);
  const [draft, setDraft] = useState<CollectionConfigEntry>(() => draftFromCollection());
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [scanned, setScanned] = useState<ScannedSubRepo[] | null>(null);
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    if (!state) return;
    const existingConfig =
      state.mode === "edit" && state.collection?.configId && settings
        ? settings.values.collections.find((entry) => entry.id === state.collection!.configId)
        : undefined;
    if (existingConfig) {
      const countsByHost = new Map<string, number>();
      for (const binding of existingConfig.rootBindings) {
        countsByHost.set(binding.hostId, (countsByHost.get(binding.hostId) ?? 0) + 1);
      }
      const keptRoots: RootBinding[] = [];
      const demotedExtras = [...existingConfig.extraProjectKeys];
      const demotedRemotes = [...existingConfig.childRemoteKeys];
      for (const binding of existingConfig.rootBindings) {
        if ((countsByHost.get(binding.hostId) ?? 0) > 1) {
          const pKey = projectBindingKey(binding.hostId, binding.projectId);
          const known = allProjects.find(
            (p) => projectBindingKey(p.hostId, p.projectId) === pKey,
          );
          const remote = known ? extractRemoteKey(known.projectKey) : null;
          demotedExtras.push(remote ?? pKey);
          if (remote) demotedRemotes.push(remote);
        } else {
          keptRoots.push(binding);
        }
      }
      setDraft({
        ...existingConfig,
        rootBindings: keptRoots,
        childRemoteKeys: Array.from(new Set(demotedRemotes)),
        extraProjectKeys: Array.from(new Set(demotedExtras)),
        excludedProjectKeys: [...existingConfig.excludedProjectKeys],
      });
    } else {
      const base = draftFromCollection(state.collection);
      if (state.mode === "create" && state.initialExtraProject) {
        const remote = extractRemoteKey(state.initialExtraProject.projectKey);
        const key =
          remote ??
          projectBindingKey(
            state.initialExtraProject.hostId,
            state.initialExtraProject.projectId,
          );
        base.extraProjectKeys = [key];
        base.childRemoteKeys = remote ? [remote] : [];
      }
      setDraft(base);
    }
    setConfirmDelete(false);
    setScanned(null);
    setSaving(false);
  }, [settings, state]);

  const knownProjectKeys = useMemo(() => {
    const map = new Map<string, HostProjectRecord>();
    for (const p of allProjects) {
      map.set(projectBindingKey(p.hostId, p.projectId), p);
    }
    return map;
  }, [allProjects]);

  const boundRootSet = useMemo(
    () => new Set(draft.rootBindings.map((b) => projectBindingKey(b.hostId, b.projectId))),
    [draft.rootBindings],
  );

  const selectedExtraSet = useMemo(() => new Set(draft.extraProjectKeys), [draft.extraProjectKeys]);
  const selectedRemoteSet = useMemo(() => new Set(draft.childRemoteKeys), [draft.childRemoteKeys]);

  const toggleRootBinding = useCallback((project: HostProjectRecord) => {
    const key = projectBindingKey(project.hostId, project.projectId);
    setDraft((current) => {
      const exists = current.rootBindings.some(
        (b) => projectBindingKey(b.hostId, b.projectId) === key,
      );
      if (exists) {
        return {
          ...current,
          rootBindings: current.rootBindings.filter(
            (b) => projectBindingKey(b.hostId, b.projectId) !== key,
          ),
        };
      }
      // Enforce at most 1 top-level umbrella root per host so unrelated projects never flatten together.
      const withoutSameHost = current.rootBindings.filter((b) => b.hostId !== project.hostId);
      return {
        ...current,
        rootBindings: [
          ...withoutSameHost,
          {
            hostId: project.hostId,
            projectId: project.projectId,
            lastKnownName: project.displayName,
            lastKnownRootPath: project.rootPath,
          },
        ],
      };
    });
  }, []);

  const toggleSubProject = useCallback((project: HostProjectRecord) => {
    const remote = extractRemoteKey(project.projectKey);
    const key = remote ?? projectBindingKey(project.hostId, project.projectId);
    setDraft((current) => {
      const hasExtra = current.extraProjectKeys.includes(key);
      const hasRemote = remote !== null && current.childRemoteKeys.includes(remote);
      if (hasExtra || hasRemote) {
        return {
          ...current,
          extraProjectKeys: current.extraProjectKeys.filter((item) => item !== key),
          childRemoteKeys: remote
            ? current.childRemoteKeys.filter((item) => item !== remote)
            : current.childRemoteKeys,
        };
      }
      return {
        ...current,
        extraProjectKeys: [...current.extraProjectKeys, key],
        childRemoteKeys: remote ? [...current.childRemoteKeys, remote] : current.childRemoteKeys,
      };
    });
  }, []);

  const handleScanPreview = useCallback(async () => {
    const root = draft.rootBindings[0];
    if (!root?.lastKnownRootPath) {
      toast.error("Bind a top-level directory first to scan its subdirectories");
      return;
    }
    setScanning(true);
    try {
      const result = await scanSubRepos({ rootPath: root.lastKnownRootPath });
      setScanned(result.subRepos);
      const discoveredRemotes = result.subRepos
        .map((r) => r.remoteKey)
        .filter((k): k is string => Boolean(k));
      if (discoveredRemotes.length > 0) {
        setDraft((current) => ({
          ...current,
          childRemoteKeys: Array.from(new Set([...current.childRemoteKeys, ...discoveredRemotes])),
        }));
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setScanning(false);
    }
  }, [draft.rootBindings, scanSubRepos, toast]);

  const handleSave = useCallback(async () => {
    if (!settings || saving) return;
    const trimmedName = draft.name.trim();
    if (!trimmedName) {
      toast.error("Collection name is required");
      return;
    }
    setSaving(true);
    const cleaned: CollectionConfigEntry = {
      ...draft,
      name: trimmedName,
      childRemoteKeys: Array.from(new Set(draft.childRemoteKeys)),
      extraProjectKeys: Array.from(new Set(draft.extraProjectKeys)),
      excludedProjectKeys: Array.from(new Set(draft.excludedProjectKeys)),
    };
    const existingIndex = settings.values.collections.findIndex((c) => c.id === cleaned.id);
    const nextCollections =
      existingIndex >= 0
        ? settings.values.collections.map((c, idx) => (idx === existingIndex ? cleaned : c))
        : [...settings.values.collections, cleaned];

    const ok = await settings.save(
      { ...settings.values, collections: nextCollections },
      settings.revision,
    );
    setSaving(false);
    if (ok) {
      toast.show("Saved collection", { variant: "success" });
      onClose();
    } else {
      toast.error(settings.saveError ?? "Failed to save collection (reloading latest settings)");
      void settings.reload();
    }
  }, [draft, onClose, saving, settings, toast]);

  const handleDelete = useCallback(async () => {
    if (!settings || !state?.collection?.configId || saving) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    const nextCollections = settings.values.collections.filter(
      (c) => c.id !== state.collection!.configId,
    );
    const ok = await settings.save(
      { ...settings.values, collections: nextCollections },
      settings.revision,
    );
    setSaving(false);
    if (ok) {
      toast.show("Removed collection override", { variant: "success" });
      onClose();
    } else {
      toast.error(settings.saveError ?? "Failed to delete collection");
      void settings.reload();
    }
  }, [confirmDelete, onClose, saving, settings, state, toast]);

  const handleExcludeAutoRoot = useCallback(async () => {
    if (!settings || !state?.collection || state.collection.isExplicit || saving) return;
    const keysToExclude = state.collection.topLevelPlacements.map((p) =>
      projectBindingKey(p.hostId, p.projectId),
    );
    if (keysToExclude.length === 0) return;
    setSaving(true);
    const ok = await settings.save(
      {
        ...settings.values,
        excludedAutoRootKeys: Array.from(
          new Set([...settings.values.excludedAutoRootKeys, ...keysToExclude]),
        ),
      },
      settings.revision,
    );
    setSaving(false);
    if (ok) {
      toast.show("Ungrouped auto-detected collection", { variant: "success" });
      onClose();
    } else {
      toast.error(settings.saveError ?? "Failed to update exclusions");
      void settings.reload();
    }
  }, [onClose, saving, settings, state, toast]);

  const labelStyle = useMemo(
    () => ({
      color: theme.colors.foregroundMuted,
      fontSize: (theme.fontSize?.sm ?? 12) - 1,
      fontWeight: "600" as const,
      marginTop: 8,
    }),
    [theme.colors.foregroundMuted, theme.fontSize?.sm],
  );
  const textStyle = useMemo(
    () => ({
      color: theme.colors.foreground,
      fontSize: theme.fontSize?.sm ?? 12,
    }),
    [theme.colors.foreground, theme.fontSize?.sm],
  );
  const mutedStyle = useMemo(
    () => ({
      color: theme.colors.foregroundMuted,
      fontSize: (theme.fontSize?.sm ?? 12) - 1,
    }),
    [theme.colors.foregroundMuted, theme.fontSize?.sm],
  );
  const inputStyle = useMemo(
    () => [
      styles.input,
      {
        color: theme.colors.foreground,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        fontSize: theme.fontSize?.base ?? 14,
      },
    ],
    [theme.colors.border, theme.colors.foreground, theme.colors.surface1, theme.fontSize?.base],
  );
  const rowStyle = useMemo(
    () => [
      styles.checkRow,
      { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
    ],
    [theme.colors.border, theme.colors.surface1],
  );

  const modalTitle =
    state?.mode === "edit" ? `Edit ${state.collection?.displayName ?? "collection"}` : "New collection";

  return (
    <Modal
      title={modalTitle}
      open={state !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content scrollable={false}>
        <View style={styles.container}>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
            {!settings ? (
              <Text style={mutedStyle}>Host settings are loading or unavailable.</Text>
            ) : (
              <>
                <Text style={labelStyle}>NAME</Text>
                <TextInput
                  value={draft.name}
                  onChangeText={(name) => setDraft((c) => ({ ...c, name }))}
                  placeholder="e.g. Platform Suite"
                  placeholderTextColor={theme.colors.foregroundMuted}
                  style={inputStyle}
                />

                <Text style={labelStyle}>ICON</Text>
                <View style={styles.chipWrap}>
                  {PRESET_COLLECTION_ICONS.map((iconName) => {
                    const selected = draft.icon === iconName;
                    return (
                      <Pressable
                        key={iconName}
                        accessibilityRole="button"
                        onPress={() => setDraft((c) => ({ ...c, icon: iconName }))}
                        style={[
                          styles.iconChip,
                          {
                            borderColor: selected ? theme.colors.accent : theme.colors.border,
                            backgroundColor: selected
                              ? theme.colors.surface2
                              : theme.colors.surface1,
                          },
                        ]}
                      >
                        <Icon
                          name={iconName}
                          size={15}
                          color={selected ? theme.colors.accent : theme.colors.foregroundMuted}
                        />
                      </Pressable>
                    );
                  })}
                </View>

                <Text style={labelStyle}>COLOR</Text>
                <View style={styles.chipWrap}>
                  {PRESET_COLLECTION_COLORS.map((color) => {
                    const selected = draft.color === color.key;
                    return (
                      <Pressable
                        key={color.key}
                        accessibilityRole="button"
                        onPress={() =>
                          setDraft((c) => ({ ...c, color: selected ? null : color.key }))
                        }
                        style={[
                          styles.colorChip,
                          {
                            borderColor: selected ? theme.colors.foreground : theme.colors.border,
                            backgroundColor: theme.colors.surface1,
                          },
                        ]}
                      >
                        <View style={[styles.colorSwatch, { backgroundColor: color.hex }]} />
                        <Text style={mutedStyle}>{color.label}</Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Text style={labelStyle}>PROJECTS IN THIS COLLECTION</Text>
                <Text style={mutedStyle}>
                  Each selected project appears as its own collapsible branch inside the collection.
                </Text>
                {allProjects
                  .filter((p) => !boundRootSet.has(projectBindingKey(p.hostId, p.projectId)))
                  .map((project) => {
                    const key = projectBindingKey(project.hostId, project.projectId);
                    const remote = extractRemoteKey(project.projectKey);
                    const checked =
                      selectedExtraSet.has(key) ||
                      (remote !== null &&
                        (selectedExtraSet.has(remote) || selectedRemoteSet.has(remote)));
                    return (
                      <Pressable
                        key={`sub:${key}`}
                        accessibilityRole="button"
                        onPress={() => toggleSubProject(project)}
                        style={[
                          rowStyle,
                          checked ? { borderColor: theme.colors.accent } : undefined,
                        ]}
                      >
                        <Icon
                          name={checked ? "Check" : "Folder"}
                          size={14}
                          color={checked ? theme.colors.accent : theme.colors.foregroundMuted}
                        />
                        <View style={styles.rowText}>
                          <Text style={textStyle}>
                            {project.displayName} · {project.hostLabel}
                          </Text>
                          <Text numberOfLines={1} style={mutedStyle}>
                            {remote ?? project.rootPath}
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })}

                <Text style={labelStyle}>
                  TOP-LEVEL UMBRELLA DIRECTORY (OPTIONAL · MAX 1 PER HOST)
                </Text>
                <Text style={mutedStyle}>
                  Only for a parent folder wrapping child Git repos (for example, PerfectChina).
                  Selecting a folder replaces any previous umbrella root on the same host.
                </Text>
                {draft.rootBindings
                  .filter((b) => !knownProjectKeys.has(projectBindingKey(b.hostId, b.projectId)))
                  .map((offline) => (
                    <View key={projectBindingKey(offline.hostId, offline.projectId)} style={rowStyle}>
                      <View style={styles.rowText}>
                        <Text style={mutedStyle}>
                          {offline.lastKnownName ?? offline.projectId} (offline)
                        </Text>
                        {offline.lastKnownRootPath ? (
                          <Text numberOfLines={1} style={mutedStyle}>
                            {offline.lastKnownRootPath}
                          </Text>
                        ) : null}
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() =>
                          setDraft((c) => ({
                            ...c,
                            rootBindings: c.rootBindings.filter(
                              (b) =>
                                !(
                                  b.hostId === offline.hostId &&
                                  b.projectId === offline.projectId
                                ),
                            ),
                          }))
                        }
                      >
                        <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
                      </Pressable>
                    </View>
                  ))}
                {allProjects.map((project) => {
                  const key = projectBindingKey(project.hostId, project.projectId);
                  const checked = boundRootSet.has(key);
                  return (
                    <Pressable
                      key={`root:${key}`}
                      accessibilityRole="button"
                      onPress={() => toggleRootBinding(project)}
                      style={[
                        rowStyle,
                        checked ? { borderColor: theme.colors.accent } : undefined,
                      ]}
                    >
                      <Icon
                        name={checked ? "Check" : "Layers"}
                        size={14}
                        color={checked ? theme.colors.accent : theme.colors.foregroundMuted}
                      />
                      <View style={styles.rowText}>
                        <Text style={textStyle}>
                          {project.displayName} · {project.hostLabel}
                        </Text>
                        <Text numberOfLines={1} style={mutedStyle}>
                          {project.rootPath}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}

                {draft.rootBindings.length > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={scanning}
                    onPress={() => void handleScanPreview()}
                    style={rowStyle}
                  >
                    <Icon name="RefreshCw" size={14} color={theme.colors.foreground} />
                    <Text style={textStyle}>
                      {scanning
                        ? "Scanning subdirectories…"
                        : "Scan top-level directory for Git remotes"}
                    </Text>
                  </Pressable>
                ) : null}
                {scanned ? (
                  <Text style={mutedStyle}>
                    Found {scanned.length} subdirectories (
                    {scanned.filter((r) => r.remoteKey).length} with Git remotes added to
                    fingerprint set).
                  </Text>
                ) : null}

                {state?.mode === "edit" && state.collection?.configId ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={saving}
                    onPress={() => void handleDelete()}
                    style={[
                      rowStyle,
                      confirmDelete ? { borderColor: theme.colors.statusDanger } : undefined,
                    ]}
                  >
                    <Icon name="Trash2" size={14} color={theme.colors.statusDanger} />
                    <Text
                      style={{
                        color: theme.colors.statusDanger,
                        fontSize: theme.fontSize?.sm ?? 12,
                      }}
                    >
                      {confirmDelete ? "Confirm delete override" : "Delete collection override"}
                    </Text>
                  </Pressable>
                ) : null}

                {state?.mode === "edit" && state.collection && !state.collection.isExplicit ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={saving}
                    onPress={() => void handleExcludeAutoRoot()}
                    style={rowStyle}
                  >
                    <Icon name="X" size={14} color={theme.colors.statusWarning} />
                    <Text
                      style={{
                        color: theme.colors.statusWarning,
                        fontSize: theme.fontSize?.sm ?? 12,
                      }}
                    >
                      Ungroup this auto-detected umbrella
                    </Text>
                  </Pressable>
                ) : null}
              </>
            )}
          </ScrollView>

          <View
            style={[
              styles.footer,
              {
                borderTopColor: theme.colors.border,
                backgroundColor: theme.colors.surface0,
              },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              onPress={onClose}
              style={[rowStyle, styles.footerButton]}
            >
              <Text style={mutedStyle}>Cancel</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={!settings || saving}
              onPress={() => void handleSave()}
              style={[
                styles.primaryButton,
                styles.footerButton,
                { backgroundColor: theme.colors.accent },
                !settings || saving ? styles.disabled : undefined,
              ]}
            >
              <Text
                style={{
                  color: theme.colors.accentForeground,
                  fontSize: theme.fontSize?.sm ?? 12,
                  fontWeight: "600",
                }}
              >
                {saving ? "Saving…" : "Save"}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 0,
    maxHeight: 520,
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: 16,
    gap: 8,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  iconChip: {
    width: 32,
    height: 32,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  colorChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
  },
  colorSwatch: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  checkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  footer: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
  },
  footerButton: {
    flex: 1,
    justifyContent: "center",
  },
  primaryButton: {
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  disabled: {
    opacity: 0.45,
  },
});
