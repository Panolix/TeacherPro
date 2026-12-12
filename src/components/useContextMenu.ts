import { useState, type MouseEvent } from "react";
import type { ContextMenuEntry } from "./ContextMenu";

/** Hook for managing floating context menu coordinates and entries. */
export function useContextMenu() {
  const [menu, setMenu] = useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const open = (e: MouseEvent, items: ContextMenuEntry[]) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX + 6, y: e.clientY + 6, items });
  };
  const close = () => setMenu(null);
  return { menu, open, close };
}
