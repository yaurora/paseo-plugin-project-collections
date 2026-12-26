import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  useAgent,
  useAgents,
  usePaseo,
  useTranslation,
  useWorkspace,
  useWorkspaces,
  type AgentRef,
  type PluginSidebarViewProps,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import {
  formatWorkspaceFallbackTag,
  resolveWorkspaceDisplayLabel,
} from "../shared/directory-tree";
import { messages } from "./messages";
import { StatusDot } from "./status-dot";
import { webContextMenuProps, type ContextMenuPosition } from "./web";

export interface WorkspaceMenuSnapshot {
  title: string;
  pinned: boolean;
  directory: string;
  branch: string | null;
  labels: readonly string[];
}

export interface WorkspaceRowProps {
  reference: WorkspaceRef;
  view: PluginSidebarViewProps;
  indent?: number;
  hostLabel?: string | null;
  showHostBadge?: boolean;
  showProjectName?: boolean;
  onOpenContextMenu(
    reference: WorkspaceRef,
    snapshot: WorkspaceMenuSnapshot,
    anchor: ContextMenuPosition | null,
  ): void;
}

function FirstAgentTitleReader({
  reference,
  onTitle,
}: {
  reference: AgentRef;
  onTitle(title: string | null): void;
}) {
  const title = useAgent(reference, (agent) => agent.title?.trim() || null);
  useEffect(() => {
    onTitle(title ?? null);
  }, [onTitle, title]);
  return null;
}

function WorkspaceAgentTitleBridge({
  workspaceKey,
  onTitle,
}: {
  workspaceKey: string;
  onTitle(title: string | null): void;
}) {
  const agentRefs = useAgents({
    where: (agent) =>
      !agent.background &&
      agent.workspace.key === workspaceKey &&
      Boolean(agent.title?.trim()),
    orderBy: (a, b) => a.createdAt.localeCompare(b.createdAt),
  });
  const firstRef = agentRefs[0] ?? null;

  useEffect(() => {
    if (!firstRef) onTitle(null);
  }, [firstRef, onTitle]);

  return firstRef ? <FirstAgentTitleReader reference={firstRef} onTitle={onTitle} /> : null;
}

function buildWorkspaceMetaParts(input: {
  showProjectName: boolean;
  projectDisplayName: string | null;
  branch: string | null;
  displayLabel: string;
  isBareUntitled: boolean;
  createdAt: string | null;
  id: string;
  indicator: string;
  indicatorLabel: string | null;
}): string[] {
  const parts: string[] = [];
  if (input.showProjectName && input.projectDisplayName) {
    parts.push(input.projectDisplayName);
  }
  if (input.branch && input.branch !== input.displayLabel) {
    parts.push(input.branch);
  }
  if (input.isBareUntitled) {
    const fallbackTag = formatWorkspaceFallbackTag({
      createdAt: input.createdAt,
      id: input.id,
    });
    if (fallbackTag) parts.push(fallbackTag);
  }
  if (input.indicator !== "done" && input.indicatorLabel) {
    parts.push(input.indicatorLabel);
  }
  return parts;
}

function WorkspaceSecondaryLine({
  showHostBadge,
  hostLabel,
  metaParts,
  badgeStyle,
  metaStyle,
}: {
  showHostBadge: boolean;
  hostLabel: string | null | undefined;
  metaParts: readonly string[];
  badgeStyle: object;
  metaStyle: object;
}) {
  const showBadge = showHostBadge && Boolean(hostLabel);
  if (!showBadge && metaParts.length === 0) return null;
  return (
    <View style={styles.secondaryLine}>
      {showBadge ? (
        <View style={badgeStyle}>
          <Text numberOfLines={1} style={metaStyle}>
            {hostLabel}
          </Text>
        </View>
      ) : null}
      {metaParts.length > 0 ? (
        <Text numberOfLines={1} style={metaStyle}>
          {metaParts.join(" · ")}
        </Text>
      ) : null}
    </View>
  );
}

function resolveWorkspaceRowDisplay(input: {
  workspace: {
    title: string | null;
    name: string;
    projectDisplayName: string | null;
    directory: string;
    branch: string | null;
  } | null;
  referenceKey: string;
  agentFallback: { key: string; title: string | null };
  untitledLabel: string;
}) {
  const { workspace, referenceKey, agentFallback, untitledLabel } = input;
  const baseDisplay = workspace
    ? resolveWorkspaceDisplayLabel({
        title: workspace.title,
        name: workspace.name,
        projectDisplayName: workspace.projectDisplayName,
        directory: workspace.directory,
        branch: workspace.branch,
      })
    : { label: "", isUntitledFallback: false };
  const agentTitle =
    baseDisplay.isUntitledFallback && agentFallback.key === referenceKey
      ? agentFallback.title
      : null;
  const display = workspace
    ? resolveWorkspaceDisplayLabel({
        title: workspace.title,
        name: workspace.name,
        projectDisplayName: workspace.projectDisplayName,
        directory: workspace.directory,
        branch: workspace.branch,
        agentTitle,
      })
    : { label: "", isUntitledFallback: false };
  const isBareUntitled = display.isUntitledFallback && !workspace?.branch && !agentTitle;
  return {
    baseDisplay,
    display,
    isBareUntitled,
    label: isBareUntitled ? untitledLabel : display.label,
    isMutedTitle: display.isUntitledFallback && !agentTitle,
  };
}

function buildWorkspaceRowStyles(input: {
  theme: PluginSidebarViewProps["theme"];
  compact: boolean;
  indent: number;
  isActive: boolean;
  isMutedTitle: boolean;
}) {
  const { theme, compact, indent, isActive, isMutedTitle } = input;
  const smFont = theme.fontSize?.sm ?? 12;
  return {
    containerStyle: [
      styles.row,
      {
        minHeight: compact ? 38 : 28,
        paddingLeft: indent,
        paddingRight: 8,
        backgroundColor: isActive ? theme.colors.surface2 : "transparent",
      },
    ],
    titleStyle: {
      color: isMutedTitle ? theme.colors.foregroundMuted : theme.colors.foreground,
      fontSize: smFont,
      lineHeight: 16,
      flexShrink: 1,
    },
    metaStyle: {
      color: theme.colors.foregroundMuted,
      fontSize: smFont - 1,
      lineHeight: 14,
      flexShrink: 1,
    },
    badgeStyle: [
      styles.badge,
      {
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
      },
    ],
  };
}

export function WorkspaceRow({
  reference,
  view,
  indent = 12,
  hostLabel,
  showHostBadge = false,
  showProjectName = false,
  onOpenContextMenu,
}: WorkspaceRowProps) {
  const { t } = useTranslation(messages);
  const workspace = useWorkspace(reference, (item) => ({
    id: item.id,
    createdAt: item.createdAt,
    title: item.title,
    name: item.name,
    indicator: item.indicator,
    indicatorLabel: item.indicatorLabel,
    branch: item.branch,
    pinnedAt: item.pinnedAt,
    directory: item.directory,
    labels: item.labels,
    projectDisplayName: item.projectDisplayName,
  }));
  const [agentFallback, setAgentFallback] = useState<{ key: string; title: string | null }>({
    key: "",
    title: null,
  });
  const handleAgentTitle = useCallback(
    (title: string | null) => {
      setAgentFallback((current) =>
        current.key === reference.key && current.title === title
          ? current
          : { key: reference.key, title },
      );
    },
    [reference.key],
  );

  const isActive = view.active.workspace?.key === reference.key;
  const open = useCallback(
    () => view.navigation.openWorkspace(reference),
    [reference, view.navigation],
  );

  const { baseDisplay, display, isBareUntitled, label, isMutedTitle } = useMemo(
    () =>
      resolveWorkspaceRowDisplay({
        workspace,
        referenceKey: reference.key,
        agentFallback,
        untitledLabel: t("common.untitledSession"),
      }),
    [agentFallback, reference.key, t, workspace],
  );
  const buildSnapshot = useCallback(
    (): WorkspaceMenuSnapshot => ({
      title: workspace?.title?.trim() || (display.isUntitledFallback ? "" : label),
      pinned: Boolean(workspace?.pinnedAt),
      directory: workspace?.directory ?? "",
      branch: workspace?.branch ?? null,
      labels: workspace?.labels ?? [],
    }),
    [display.isUntitledFallback, label, workspace],
  );

  const openMenu = useCallback(
    (pos: ContextMenuPosition | null) => onOpenContextMenu(reference, buildSnapshot(), pos),
    [buildSnapshot, onOpenContextMenu, reference],
  );
  const handleButtonMenu = useCallback(() => openMenu(null), [openMenu]);
  const contextMenuProps = useMemo(() => webContextMenuProps(openMenu), [openMenu]);
  const rowStyles = useMemo(
    () =>
      buildWorkspaceRowStyles({
        theme: view.theme,
        compact: view.layout.compact,
        indent,
        isActive,
        isMutedTitle,
      }),
    [indent, isActive, isMutedTitle, view.layout.compact, view.theme],
  );

  if (!workspace) return null;

  const metaParts = buildWorkspaceMetaParts({
    showProjectName,
    projectDisplayName: workspace.projectDisplayName,
    branch: workspace.branch,
    displayLabel: display.label,
    isBareUntitled,
    createdAt: workspace.createdAt,
    id: workspace.id,
    indicator: workspace.indicator,
    indicatorLabel: workspace.indicatorLabel,
  });

  return (
    <View style={rowStyles.containerStyle} {...contextMenuProps}>
      {baseDisplay.isUntitledFallback ? (
        <WorkspaceAgentTitleBridge workspaceKey={reference.key} onTitle={handleAgentTitle} />
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("sidebar.openWorkspaceA11y", { name: label })}
        onPress={open}
        onLongPress={handleButtonMenu}
        style={styles.mainPressable}
      >
        <View style={styles.primaryLine}>
          <StatusDot indicator={workspace.indicator} theme={view.theme} size={7} />
          <Text numberOfLines={1} style={rowStyles.titleStyle}>
            {label}
          </Text>
          {workspace.pinnedAt ? (
            <Icon name="Pin" size={11} color={view.theme.colors.foregroundMuted} />
          ) : null}
        </View>
        <WorkspaceSecondaryLine
          showHostBadge={showHostBadge}
          hostLabel={hostLabel}
          metaParts={metaParts}
          badgeStyle={rowStyles.badgeStyle}
          metaStyle={rowStyles.metaStyle}
        />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("sidebar.actionsForA11y", { name: label })}
        onPress={handleButtonMenu}
        hitSlop={6}
        style={styles.actionButton}
      >
        <Icon name="MoreHorizontal" size={14} color={view.theme.colors.foregroundMuted} />
      </Pressable>
    </View>
  );
}

export interface WorkspaceTarget {
  reference: WorkspaceRef;
  snapshot: WorkspaceMenuSnapshot;
}

function WorkspaceRenameModalBody({
  target,
  theme,
  onClose,
}: {
  target: WorkspaceTarget;
  theme: PluginSidebarViewProps["theme"];
  onClose(): void;
}) {
  const paseo = usePaseo();
  const toast = useToast();
  const { t } = useTranslation(messages);
  const [draftTitle, setDraftTitle] = useState(target.snapshot.title);
  const [busy, setBusy] = useState(false);

  const submit = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const trimmed = draftTitle.trim();
      await paseo.workspaces.ref(target.reference).setTitle(trimmed || null);
      toast.show(t("workspace.updatedTitleToast"), { variant: "success" });
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  }, [busy, draftTitle, onClose, paseo.workspaces, t, target.reference, toast]);

  const mutedStyle = useMemo(
    () => ({ color: theme.colors.foregroundMuted, fontSize: theme.fontSize?.sm ?? 12 }),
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

  return (
    <View style={styles.modalBody}>
      <Text style={mutedStyle}>{t("workspace.renameHint")}</Text>
      <TextInput
        value={draftTitle}
        onChangeText={setDraftTitle}
        placeholder={t("workspace.renamePlaceholder")}
        placeholderTextColor={theme.colors.foregroundMuted}
        autoFocus
        style={inputStyle}
        onSubmitEditing={() => void submit()}
      />
      <View style={styles.modalFooterRow}>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={onClose}
          style={[
            styles.modalItem,
            styles.flexButton,
            { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
          ]}
        >
          <Text style={mutedStyle}>{t("common.cancel")}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => void submit()}
          style={[
            styles.modalItem,
            styles.flexButton,
            { backgroundColor: theme.colors.accent, borderColor: theme.colors.accent },
          ]}
        >
          <Text
            style={{
              color: theme.colors.accentForeground,
              fontSize: theme.fontSize?.base ?? 14,
              fontWeight: "600",
            }}
          >
            {busy ? t("common.saving") : t("common.save")}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function WorkspaceRenameModal({
  target,
  theme,
  onClose,
}: {
  target: WorkspaceTarget | null;
  theme: PluginSidebarViewProps["theme"];
  onClose(): void;
}) {
  const { t } = useTranslation(messages);
  return (
    <Modal
      title={t("workspace.renameTitle")}
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content>
        {target ? (
          <WorkspaceRenameModalBody
            key={`${target.reference.key}:${target.snapshot.title}`}
            target={target}
            theme={theme}
            onClose={onClose}
          />
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

function LabelsEditorBody({
  target,
  theme,
  onClose,
}: {
  target: WorkspaceTarget;
  theme: PluginSidebarViewProps["theme"];
  onClose(): void;
}) {
  const paseo = usePaseo();
  const toast = useToast();
  const { t } = useTranslation(messages);
  const liveLabels = useWorkspace(target.reference, (item) => item.labels);
  const labelGroups = useWorkspaces({ groupBy: (item) => item.labels });
  const [newLabel, setNewLabel] = useState("");
  const [busyLabel, setBusyLabel] = useState<string | null>(null);

  const assignedSet = useMemo(
    () => new Set(liveLabels ?? target.snapshot.labels),
    [liveLabels, target.snapshot.labels],
  );

  const allLabels = useMemo(() => {
    const names = new Set<string>(assignedSet);
    for (const group of labelGroups) {
      if (group.key.trim()) names.add(group.key);
    }
    return Array.from(names).sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: "base" }),
    );
  }, [assignedSet, labelGroups]);

  const toggleLabel = useCallback(
    async (name: string, assigned: boolean) => {
      const trimmed = name.trim();
      if (!trimmed || busyLabel !== null) return;
      setBusyLabel(trimmed);
      try {
        await paseo.workspaces.ref(target.reference).setLabel(trimmed, { assigned });
        if (assigned && trimmed === newLabel.trim()) {
          setNewLabel("");
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      } finally {
        setBusyLabel(null);
      }
    },
    [busyLabel, newLabel, paseo.workspaces, target.reference, toast],
  );

  const textStyle = useMemo(
    () => ({ color: theme.colors.foreground, fontSize: theme.fontSize?.sm ?? 12 }),
    [theme.colors.foreground, theme.fontSize?.sm],
  );
  const mutedStyle = useMemo(
    () => ({ color: theme.colors.foregroundMuted, fontSize: (theme.fontSize?.sm ?? 12) - 1 }),
    [theme.colors.foregroundMuted, theme.fontSize?.sm],
  );
  const inputStyle = useMemo(
    () => [
      styles.input,
      styles.flexInput,
      {
        color: theme.colors.foreground,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        fontSize: theme.fontSize?.sm ?? 12,
      },
    ],
    [theme.colors.border, theme.colors.foreground, theme.colors.surface1, theme.fontSize?.sm],
  );

  return (
    <View style={styles.labelsContainer}>
      <View style={styles.addLabelRow}>
        <TextInput
          value={newLabel}
          onChangeText={setNewLabel}
          placeholder={t("workspace.addLabelPlaceholder")}
          placeholderTextColor={theme.colors.foregroundMuted}
          style={inputStyle}
          onSubmitEditing={() => void toggleLabel(newLabel, true)}
        />
        <Pressable
          accessibilityRole="button"
          disabled={!newLabel.trim() || busyLabel !== null}
          onPress={() => void toggleLabel(newLabel, true)}
          style={[
            styles.addLabelButton,
            { backgroundColor: theme.colors.accent },
            !newLabel.trim() || busyLabel !== null ? styles.disabled : undefined,
          ]}
        >
          <Text
            style={{
              color: theme.colors.accentForeground,
              fontSize: theme.fontSize?.sm ?? 12,
              fontWeight: "600",
            }}
          >
            {t("common.add")}
          </Text>
        </Pressable>
      </View>

      <ScrollView style={styles.labelsScroll} contentContainerStyle={styles.labelsList}>
        {allLabels.length === 0 ? (
          <Text style={mutedStyle}>{t("workspace.noLabels")}</Text>
        ) : (
          allLabels.map((name) => {
            const assigned = assignedSet.has(name);
            return (
              <Pressable
                key={name}
                accessibilityRole="button"
                disabled={busyLabel !== null}
                onPress={() => void toggleLabel(name, !assigned)}
                style={[
                  styles.modalItem,
                  {
                    backgroundColor: theme.colors.surface1,
                    borderColor: assigned ? theme.colors.accent : theme.colors.border,
                  },
                ]}
              >
                <Icon
                  name={assigned ? "Check" : "Tag"}
                  size={14}
                  color={assigned ? theme.colors.accent : theme.colors.foregroundMuted}
                />
                <Text numberOfLines={1} style={[textStyle, { flex: 1 }]}>
                  {name}
                </Text>
              </Pressable>
            );
          })
        )}
      </ScrollView>

      <Pressable
        accessibilityRole="button"
        onPress={onClose}
        style={[
          styles.modalItem,
          styles.doneButton,
          { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
        ]}
      >
        <Text style={textStyle}>{t("common.done")}</Text>
      </Pressable>
    </View>
  );
}

export function WorkspaceLabelsModal({
  target,
  theme,
  onClose,
}: {
  target: WorkspaceTarget | null;
  theme: PluginSidebarViewProps["theme"];
  onClose(): void;
}) {
  const { t } = useTranslation(messages);
  return (
    <Modal
      title={
        target
          ? t("workspace.labelsTitleWithName", { name: target.snapshot.title })
          : t("workspace.labelsTitle")
      }
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content scrollable={false}>
        {target ? <LabelsEditorBody target={target} theme={theme} onClose={onClose} /> : null}
      </Modal.Content>
    </Modal>
  );
}

export interface ForceArchiveTarget {
  reference: WorkspaceRef;
  title: string;
  warnings: readonly string[];
}

export function WorkspaceForceArchiveModal({
  target,
  theme,
  onClose,
}: {
  target: ForceArchiveTarget | null;
  theme: PluginSidebarViewProps["theme"];
  onClose(): void;
}) {
  const paseo = usePaseo();
  const toast = useToast();
  const { t } = useTranslation(messages);
  const [busy, setBusy] = useState(false);

  const handleForceArchive = useCallback(async () => {
    if (!target || busy) return;
    setBusy(true);
    try {
      const result = await paseo.workspaces.ref(target.reference).archive({ force: true });
      if (result.archivedAt) {
        toast.show(t("sidebar.archivedToast"), { variant: "success" });
        onClose();
      } else {
        toast.error(result.error ?? t("workspace.forceArchiveFailed"));
        setBusy(false);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  }, [busy, onClose, paseo.workspaces, t, target, toast]);

  const textStyle = useMemo(
    () => ({ color: theme.colors.foreground, fontSize: theme.fontSize?.sm ?? 12 }),
    [theme.colors.foreground, theme.fontSize?.sm],
  );
  const warningStyle = useMemo(
    () => ({ color: theme.colors.statusWarning, fontSize: theme.fontSize?.sm ?? 12 }),
    [theme.colors.statusWarning, theme.fontSize?.sm],
  );

  return (
    <Modal
      title={
        target
          ? t("workspace.archiveTitleWithName", { name: target.title })
          : t("workspace.archiveTitle")
      }
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content>
        <View style={styles.modalBody}>
          <Text style={textStyle}>{t("workspace.archiveBlockedHint")}</Text>
          {target?.warnings.map((warning, idx) => (
            <View
              key={`${idx}:${warning}`}
              style={[
                styles.warningBox,
                {
                  backgroundColor: theme.colors.surface1,
                  borderColor: theme.colors.statusWarning,
                },
              ]}
            >
              <Icon name="AlertTriangle" size={14} color={theme.colors.statusWarning} />
              <Text style={[warningStyle, { flex: 1 }]}>{warning}</Text>
            </View>
          ))}
          <View style={styles.modalFooterRow}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={onClose}
              style={[
                styles.modalItem,
                styles.flexButton,
                { backgroundColor: theme.colors.surface1, borderColor: theme.colors.border },
              ]}
            >
              <Text style={textStyle}>{t("common.cancel")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void handleForceArchive()}
              style={[
                styles.modalItem,
                styles.flexButton,
                {
                  backgroundColor: theme.colors.statusDanger,
                  borderColor: theme.colors.statusDanger,
                },
              ]}
            >
              <Text
                style={{
                  color: theme.colors.accentForeground,
                  fontSize: theme.fontSize?.sm ?? 12,
                  fontWeight: "600",
                }}
              >
                {busy ? t("workspace.archiving") : t("workspace.forceArchive")}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 4,
    borderRadius: 6,
    marginHorizontal: 4,
    gap: 4,
  },
  mainPressable: {
    flex: 1,
    minWidth: 0,
    justifyContent: "center",
    gap: 2,
  },
  primaryLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
  },
  secondaryLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 13,
    minWidth: 0,
  },
  badge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    maxWidth: 96,
  },
  actionButton: {
    paddingHorizontal: 4,
    paddingVertical: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  modalBody: {
    gap: 10,
  },
  modalItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  modalFooterRow: {
    flexDirection: "row",
    gap: 8,
  },
  flexButton: {
    flex: 1,
    justifyContent: "center",
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  flexInput: {
    flex: 1,
    minWidth: 0,
  },
  labelsContainer: {
    flex: 1,
    minHeight: 0,
    maxHeight: 420,
    padding: 16,
    gap: 10,
  },
  addLabelRow: {
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
  },
  addLabelButton: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  labelsScroll: {
    flex: 1,
  },
  labelsList: {
    gap: 6,
  },
  doneButton: {
    justifyContent: "center",
  },
  warningBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  disabled: {
    opacity: 0.45,
  },
});
