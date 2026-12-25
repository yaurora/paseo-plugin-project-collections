import { useEffect } from "react";
import { Platform } from "react-native";

export interface ContextMenuPosition {
  x: number;
  y: number;
}

interface WebContextMenuEvent {
  preventDefault?(): void;
  stopPropagation?(): void;
  clientX?: number;
  clientY?: number;
  nativeEvent?: {
    clientX?: number;
    clientY?: number;
    pageX?: number;
    pageY?: number;
  };
}

interface WebKeyboardEvent {
  key?: string;
}

interface WebEventTarget {
  addEventListener?(type: string, listener: (event: WebKeyboardEvent) => void): void;
  removeEventListener?(type: string, listener: (event: WebKeyboardEvent) => void): void;
}

/**
 * Returns a web-only `onContextMenu` handler prop. On native platforms this returns an
 * empty object so React Native never sees web-specific handlers.
 */
export function webContextMenuProps(
  onOpen: (position: ContextMenuPosition) => void,
): Record<string, unknown> {
  if (Platform.OS !== "web") return {};
  return {
    onContextMenu(event: WebContextMenuEvent) {
      event.preventDefault?.();
      event.stopPropagation?.();
      const x =
        event.clientX ??
        event.nativeEvent?.clientX ??
        event.nativeEvent?.pageX ??
        0;
      const y =
        event.clientY ??
        event.nativeEvent?.clientY ??
        event.nativeEvent?.pageY ??
        0;
      onOpen({ x, y });
    },
  };
}

/**
 * Listens for Escape on web while a floating context menu is open. No-op on native.
 */
export function useWebEscapeDismiss(open: boolean, onClose: () => void): void {
  useEffect(() => {
    if (Platform.OS !== "web" || !open) return;
    const host = globalThis as unknown as WebEventTarget;
    if (typeof host.addEventListener !== "function") return;
    const handler = (event: WebKeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    host.addEventListener("keydown", handler);
    return () => {
      host.removeEventListener?.("keydown", handler);
    };
  }, [onClose, open]);
}
