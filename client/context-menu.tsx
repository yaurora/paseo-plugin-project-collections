import { useMemo, useState } from "react";
import {
  Dimensions,
  Modal as NativeModal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import {
  useWebEscapeDismiss,
  webContextMenuProps,
  type ContextMenuPosition,
} from "./web";

export type ContextMenuItemEntry =
  | {
      kind: "item";
      id: string;
      label: string;
      icon: string;
      tone?: "default" | "danger" | "muted";
      disabled?: boolean;
      detail?: string;
      onSelect(): void;
    }
  | {
      kind: "separator";
      id: string;
    };

const MENU_WIDTH = 240;
const EDGE_MARGIN = 8;

function estimateMenuHeight(items: readonly ContextMenuItemEntry[]): number {
  let height = 10;
  for (const item of items) {
    height += item.kind === "separator" ? 9 : 34;
  }
  return height;
}

export function FloatingContextMenu({
  open,
  title,
  anchor,
  items,
  theme,
  layout,
  onClose,
}: {
  open: boolean;
  title: string;
  anchor: ContextMenuPosition | null;
  items: readonly ContextMenuItemEntry[];
  theme: PluginHostProps["theme"];
  layout: PluginHostProps["layout"];
  onClose(): void;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const usePointerMenu = Platform.OS === "web" && !layout.compact && anchor !== null;

  useWebEscapeDismiss(open && usePointerMenu, onClose);

  const clampedPosition = useMemo(() => {
    if (!anchor) return { left: EDGE_MARGIN, top: EDGE_MARGIN };
    const dims = Dimensions.get("window");
    const estimatedHeight = estimateMenuHeight(items);
    const maxLeft = Math.max(EDGE_MARGIN, dims.width - MENU_WIDTH - EDGE_MARGIN);
    const maxTop = Math.max(EDGE_MARGIN, dims.height - estimatedHeight - EDGE_MARGIN);
    return {
      left: Math.min(Math.max(EDGE_MARGIN, anchor.x), maxLeft),
      top: Math.min(Math.max(EDGE_MARGIN, anchor.y), maxTop),
    };
  }, [anchor, items]);

  const backdropDismissProps = useMemo(
    () =>
      webContextMenuProps(() => {
        onClose();
      }),
    [onClose],
  );

  if (!open || items.length === 0) return null;

  if (usePointerMenu) {
    return (
      <NativeModal
        transparent
        animationType="none"
        visible={open}
        onRequestClose={onClose}
      >
        <View style={styles.overlay}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close context menu"
            onPress={onClose}
            style={styles.backdrop}
            {...backdropDismissProps}
          />
          <View
            style={[
              styles.floatingMenu,
              {
                left: clampedPosition.left,
                top: clampedPosition.top,
                width: MENU_WIDTH,
                backgroundColor: theme.colors.surface1,
                borderColor: theme.colors.border,
              },
            ]}
          >
            {items.map((entry) => {
              if (entry.kind === "separator") {
                return (
                  <View
                    key={entry.id}
                    style={[styles.separator, { backgroundColor: theme.colors.border }]}
                  />
                );
              }
              const hovered = hoveredId === entry.id && !entry.disabled;
              const color =
                entry.tone === "danger"
                  ? theme.colors.statusDanger
                  : entry.tone === "muted" || entry.disabled
                    ? theme.colors.foregroundMuted
                    : theme.colors.foreground;
              return (
                <Pressable
                  key={entry.id}
                  accessibilityRole="menuitem"
                  disabled={entry.disabled}
                  onHoverIn={() => setHoveredId(entry.id)}
                  onHoverOut={() =>
                    setHoveredId((current) => (current === entry.id ? null : current))
                  }
                  onPress={() => {
                    onClose();
                    entry.onSelect();
                  }}
                  style={({ pressed }) => [
                    styles.menuItem,
                    (hovered || pressed) && !entry.disabled
                      ? { backgroundColor: theme.colors.surface2 }
                      : undefined,
                    entry.disabled ? styles.disabled : undefined,
                  ]}
                >
                  <Icon
                    name={entry.icon}
                    size={14}
                    color={
                      entry.tone === "danger"
                        ? theme.colors.statusDanger
                        : theme.colors.foregroundMuted
                    }
                  />
                  <Text
                    numberOfLines={1}
                    style={{
                      color,
                      fontSize: theme.fontSize?.sm ?? 12,
                      lineHeight: 16,
                      flex: 1,
                    }}
                  >
                    {entry.label}
                  </Text>
                  {entry.detail ? (
                    <Text
                      numberOfLines={1}
                      style={{
                        color: theme.colors.foregroundMuted,
                        fontSize: (theme.fontSize?.sm ?? 12) - 1,
                        maxWidth: 80,
                      }}
                    >
                      {entry.detail}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      </NativeModal>
    );
  }

  return (
    <Modal
      title={title}
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Modal.Content scrollable={false}>
        <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetContent}>
          {items.map((entry) => {
            if (entry.kind === "separator") {
              return (
                <View
                  key={entry.id}
                  style={[styles.sheetSeparator, { backgroundColor: theme.colors.border }]}
                />
              );
            }
            const color =
              entry.tone === "danger"
                ? theme.colors.statusDanger
                : entry.tone === "muted" || entry.disabled
                  ? theme.colors.foregroundMuted
                  : theme.colors.foreground;
            return (
              <Pressable
                key={entry.id}
                accessibilityRole="button"
                disabled={entry.disabled}
                onPress={() => {
                  onClose();
                  entry.onSelect();
                }}
                style={({ pressed }) => [
                  styles.sheetItem,
                  {
                    backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface1,
                    borderColor: theme.colors.border,
                  },
                  entry.disabled ? styles.disabled : undefined,
                ]}
              >
                <Icon
                  name={entry.icon}
                  size={15}
                  color={
                    entry.tone === "danger"
                      ? theme.colors.statusDanger
                      : theme.colors.foregroundMuted
                  }
                />
                <Text
                  numberOfLines={1}
                  style={{
                    color,
                    fontSize: theme.fontSize?.base ?? 14,
                    flex: 1,
                  }}
                >
                  {entry.label}
                </Text>
                {entry.detail ? (
                  <Text
                    numberOfLines={1}
                    style={{
                      color: theme.colors.foregroundMuted,
                      fontSize: theme.fontSize?.sm ?? 12,
                      maxWidth: 100,
                    }}
                  >
                    {entry.detail}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </Modal.Content>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    position: "relative",
  },
  backdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  floatingMenu: {
    position: "absolute",
    borderRadius: 8,
    borderWidth: 1,
    paddingVertical: 4,
    paddingHorizontal: 4,
    gap: 1,
    shadowColor: "#000000",
    shadowOpacity: 0.28,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 12,
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: 5,
    minHeight: 30,
  },
  separator: {
    height: 1,
    marginVertical: 4,
    marginHorizontal: 6,
  },
  disabled: {
    opacity: 0.45,
  },
  sheetScroll: {
    flex: 1,
  },
  sheetContent: {
    padding: 16,
    gap: 8,
  },
  sheetItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 8,
    borderWidth: 1,
  },
  sheetSeparator: {
    height: 1,
    marginVertical: 2,
  },
});
