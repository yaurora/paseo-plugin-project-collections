import { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  usePaseo,
  useWorkspace,
  type PluginSidebarViewProps,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { StatusDot } from "./status-dot";

export interface WorkspaceRowProps {
  reference: WorkspaceRef;
  view: PluginSidebarViewProps;
  indent?: number;
  hostLabel?: string | null;
  showHostBadge?: boolean;
  showProjectName?: boolean;
  onOpenActions(reference: WorkspaceRef, snapshot: { title: string; pinned: boolean }): void;
}

export function WorkspaceRow({
  reference,
  view,
  indent = 12,
  hostLabel,
  showHostBadge = false,
  showProjectName = false,
  onOpenActions,
}: WorkspaceRowProps) {
  const workspace = useWorkspace(reference, (item) => ({
    title: item.title,
    name: item.name,
    indicator: item.indicator,
    indicatorLabel: item.indicatorLabel,
    branch: item.branch,
    pinnedAt: item.pinnedAt,
    projectDisplayName: item.projectDisplayName,
  }));

  const isActive = view.active.workspace?.key === reference.key;
  const open = useCallback(
    () => view.navigation.openWorkspace(reference),
    [reference, view.navigation],
  );

  const label = workspace ? (workspace.title ?? workspace.name) : "";
  const isPinned = Boolean(workspace?.pinnedAt);

  const handleActions = useCallback(() => {
    onOpenActions(reference, { title: label, pinned: isPinned });
  }, [isPinned, label, onOpenActions, reference]);

  const containerStyle = useMemo(
    () => [
      styles.row,
      {
        minHeight: view.layout.compact ? 38 : 28,
        paddingLeft: indent,
        paddingRight: 8,
        backgroundColor: isActive ? view.theme.colors.surface2 : "transparent",
      },
    ],
    [indent, isActive, view.layout.compact, view.theme.colors.surface2],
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
      lineHeight: 14,
      flexShrink: 1,
    }),
    [view.theme.colors.foregroundMuted, view.theme.fontSize?.sm],
  );

  const badgeStyle = useMemo(
    () => [
      styles.badge,
      {
        backgroundColor: view.theme.colors.surface1,
        borderColor: view.theme.colors.border,
      },
    ],
    [view.theme.colors.border, view.theme.colors.surface1],
  );

  if (!workspace) return null;

  const metaParts: string[] = [];
  if (showProjectName && workspace.projectDisplayName) {
    metaParts.push(workspace.projectDisplayName);
  }
  if (workspace.branch) {
    metaParts.push(workspace.branch);
  }
  if (workspace.indicator !== "done" && workspace.indicatorLabel) {
    metaParts.push(workspace.indicatorLabel);
  }
  const hasSecondary = metaParts.length > 0 || (showHostBadge && Boolean(hostLabel));

  return (
    <View style={containerStyle}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open workspace ${label}`}
        onPress={open}
        onLongPress={handleActions}
        style={styles.mainPressable}
      >
        <View style={styles.primaryLine}>
          <StatusDot indicator={workspace.indicator} theme={view.theme} size={7} />
          <Text numberOfLines={1} style={titleStyle}>
            {label}
          </Text>
          {isPinned ? (
            <Icon name="Pin" size={11} color={view.theme.colors.foregroundMuted} />
          ) : null}
        </View>
        {hasSecondary ? (
          <View style={styles.secondaryLine}>
            {showHostBadge && hostLabel ? (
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
        ) : null}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Actions for ${label}`}
        onPress={handleActions}
        hitSlop={6}
        style={styles.actionButton}
      >
        <Icon name="MoreHorizontal" size={14} color={view.theme.colors.foregroundMuted} />
      </Pressable>
    </View>
  );
}

export interface WorkspaceActionTarget {
  reference: WorkspaceRef;
  title: string;
  pinned: boolean;
}

export function WorkspaceActionModal({
  target,
  theme,
  onClose,
}: {
  target: WorkspaceActionTarget | null;
  theme: PluginSidebarViewProps["theme"];
  onClose(): void;
}) {
  const paseo = usePaseo();
  const toast = useToast();
  const [renaming, setRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [busy, setBusy] = useState(false);

  const resetAndClose = useCallback(() => {
    setRenaming(false);
    setDraftTitle("");
    setConfirmArchive(false);
    setBusy(false);
    onClose();
  }, [onClose]);

  const handleTogglePin = useCallback(async () => {
    if (!target || busy) return;
    setBusy(true);
    try {
      await paseo.workspaces.ref(target.reference).setPinned(!target.pinned);
      toast.show(target.pinned ? "Unpinned workspace" : "Pinned workspace", { variant: "success" });
      resetAndClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  }, [busy, paseo.workspaces, resetAndClose, target, toast]);

  const startRename = useCallback(() => {
    if (!target) return;
    setDraftTitle(target.title);
    setRenaming(true);
    setConfirmArchive(false);
  }, [target]);

  const submitRename = useCallback(async () => {
    if (!target || busy) return;
    setBusy(true);
    try {
      const trimmed = draftTitle.trim();
      await paseo.workspaces.ref(target.reference).setTitle(trimmed || null);
      toast.show("Updated workspace title", { variant: "success" });
      resetAndClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  }, [busy, draftTitle, paseo.workspaces, resetAndClose, target, toast]);

  const handleArchive = useCallback(async () => {
    if (!target || busy) return;
    if (!confirmArchive) {
      setConfirmArchive(true);
      setRenaming(false);
      return;
    }
    setBusy(true);
    try {
      const result = await paseo.workspaces.ref(target.reference).archive();
      if (result.archivedAt) {
        toast.show("Archived workspace", { variant: "success" });
        resetAndClose();
      } else {
        const reason =
          result.error ??
          (result.warnings && result.warnings.length > 0
            ? result.warnings.map((w) => w.message).join("\n")
            : "Archive was blocked by warnings.");
        toast.error(reason);
        setBusy(false);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  }, [busy, confirmArchive, paseo.workspaces, resetAndClose, target, toast]);

  const titleStyle = useMemo(
    () => ({ color: theme.colors.foreground, fontSize: theme.fontSize?.base ?? 14 }),
    [theme.colors.foreground, theme.fontSize?.base],
  );
  const mutedStyle = useMemo(
    () => ({ color: theme.colors.foregroundMuted, fontSize: theme.fontSize?.sm ?? 12 }),
    [theme.colors.foregroundMuted, theme.fontSize?.sm],
  );
  const dangerStyle = useMemo(
    () => ({ color: theme.colors.statusDanger, fontSize: theme.fontSize?.base ?? 14 }),
    [theme.colors.statusDanger, theme.fontSize?.base],
  );
  const itemStyle = useMemo(
    () => [
      styles.modalItem,
      {
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
      },
    ],
    [theme.colors.border, theme.colors.surface1],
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
    <Modal
      title={target?.title || "Workspace actions"}
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) resetAndClose();
      }}
    >
      <Modal.Content>
        <View style={styles.modalBody}>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void handleTogglePin()}
            style={itemStyle}
          >
            <Icon
              name={target?.pinned ? "PinOff" : "Pin"}
              size={15}
              color={theme.colors.foreground}
            />
            <Text style={titleStyle}>{target?.pinned ? "Unpin" : "Pin to top"}</Text>
          </Pressable>

          {!renaming ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={startRename}
              style={itemStyle}
            >
              <Icon name="Pencil" size={15} color={theme.colors.foreground} />
              <Text style={titleStyle}>Rename</Text>
            </Pressable>
          ) : (
            <View style={styles.renameBox}>
              <Text style={mutedStyle}>Leave blank to restore default name</Text>
              <TextInput
                value={draftTitle}
                onChangeText={setDraftTitle}
                placeholder="Workspace title"
                placeholderTextColor={theme.colors.foregroundMuted}
                autoFocus
                style={inputStyle}
                onSubmitEditing={() => void submitRename()}
              />
              <View style={styles.renameActions}>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => setRenaming(false)}
                  style={[itemStyle, styles.flexButton]}
                >
                  <Text style={mutedStyle}>Cancel</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void submitRename()}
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
                    }}
                  >
                    Save
                  </Text>
                </Pressable>
              </View>
            </View>
          )}

          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void handleArchive()}
            style={[
              itemStyle,
              confirmArchive ? { borderColor: theme.colors.statusDanger } : undefined,
            ]}
          >
            <Icon name="Archive" size={15} color={theme.colors.statusDanger} />
            <Text style={dangerStyle}>
              {confirmArchive ? "Confirm archive workspace" : "Archive workspace"}
            </Text>
          </Pressable>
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
  renameBox: {
    gap: 8,
  },
  renameActions: {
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
});
