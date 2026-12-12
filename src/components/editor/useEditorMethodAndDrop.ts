import { useCallback, useEffect, useState, type RefObject } from "react";
import type { Editor as TipTapEditor } from "@tiptap/react";
import type { DraggedMaterialRef, PendingMaterialDropRef } from "../../store";
import { useAppStore } from "../../store";
import { useTranslation } from "../../i18n/useTranslation";
import type { MaterialDropPayload } from "../../utils/editorDnD";
import { getMaterialDropPayload, hasMaterialDropData, hasMethodDropData } from "../../utils/editorDnD";
import type { MethodBankItem, MethodBankType, MethodDropPayload } from "../../utils/methodBank";
import { getMethodDropPayload, parseMethodBankSeed } from "../../utils/methodBank";
import {
  clampSlashMenuPosition,
  getSelectionMethodColumnType,
  getSlashSuggestionsForType,
  isSelectionInLessonTableBody,
  resolveCurrentRowColumnInsertPos,
  resolveEditorDropTarget,
} from "./methodDropHelpers";
import type { SlashMenuState } from "./SlashMethodMenu";

interface UseEditorMethodAndDropParams {
  editor: TipTapEditor | null;
  editorSurfaceRef: RefObject<HTMLDivElement | null>;
  language: "en" | "de";
  draggedMaterial: DraggedMaterialRef | null;
  setDraggedMaterial: (material: DraggedMaterialRef | null) => void;
  pendingMaterialDrop: PendingMaterialDropRef | null;
  setPendingMaterialDrop: (drop: PendingMaterialDropRef | null) => void;
  logDebug: (source: string, action: string, detail?: string) => void;
}

const TARGET_COLUMN_BY_METHOD_TYPE: Record<MethodBankType, number> = {
  phase: 1,
  method: 2,
  socialForm: 3,
};

/**
 * Manages method-bank loading, table slash-command completion, and drag-and-drop
 * insertion of methods and vault materials into the lesson editor.
 */
export function useEditorMethodAndDrop({
  editor,
  editorSurfaceRef,
  language,
  draggedMaterial,
  setDraggedMaterial,
  pendingMaterialDrop,
  setPendingMaterialDrop,
  logDebug,
}: UseEditorMethodAndDropParams) {
  const { t } = useTranslation();
  const lessonEditorDragDropEnabled = true;

  const [methodBankItems, setMethodBankItems] = useState<MethodBankItem[]>([]);
  const [methodBankLoading, setMethodBankLoading] = useState(true);
  const [methodBankError, setMethodBankError] = useState<string | null>(null);
  const [draggedMethod, setDraggedMethod] = useState<MethodDropPayload | null>(null);
  const [slashMenu, setSlashMenu] = useState<SlashMenuState | null>(null);
  const [, setIsEditorDropActive] = useState(false);

  useEffect(() => {
    let isCancelled = false;

    const loadMethodBank = async () => {
      setMethodBankLoading(true);
      setMethodBankError(null);

      try {
        const url = language === "de" ? "/method-bank.de.json" : "/method-bank.json";
        const response = await fetch(url, { cache: "no-store" });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const parsed = parseMethodBankSeed(await response.json());
        if (!isCancelled) {
          setMethodBankItems(parsed);
        }
      } catch (error) {
        if (!isCancelled) {
          setMethodBankItems([]);
          setMethodBankError(`${t("editor.methodBank.loadingFailed")}: ${String(error)}`);
        }
      } finally {
        if (!isCancelled) {
          setMethodBankLoading(false);
        }
      }
    };

    void loadMethodBank();

    return () => {
      isCancelled = true;
    };
  }, [language, t]);

  const getSlashSuggestions = useCallback(
    (requiredType: string, query: string): MethodBankItem[] =>
      getSlashSuggestionsForType(methodBankItems, requiredType, query),
    [methodBankItems],
  );

  const insertMethodFromSlash = useCallback(
    (entry: MethodBankItem) => {
      if (!editor || !slashMenu) {
        return;
      }

      const didInsert = editor
        .chain()
        .focus()
        .insertContentAt({ from: slashMenu.from, to: slashMenu.to }, `${entry.title} `)
        .run();

      if (didInsert) {
        logDebug("editor", "method-slash-insert", `${entry.type}:${entry.title}`);
      }

      setSlashMenu(null);
    },
    [editor, logDebug, slashMenu],
  );

  const refreshSlashMenu = useCallback(() => {
    if (!editor || !methodBankItems.length) {
      setSlashMenu(null);
      return;
    }

    const { selection } = editor.state;
    if (!selection.empty) {
      setSlashMenu(null);
      return;
    }

    const requiredType = getSelectionMethodColumnType(editor.state);
    if (!requiredType) {
      setSlashMenu(null);
      return;
    }

    const { $from, from } = selection;
    const parent = $from.parent;
    if (!parent.isTextblock) {
      setSlashMenu(null);
      return;
    }

    const textBefore = parent.textBetween(0, $from.parentOffset, undefined, " ");
    const match = textBefore.match(/(?:^|\s)\/([\w-]*)$/);
    if (!match) {
      setSlashMenu(null);
      return;
    }

    const query = match[1] || "";
    const slashFrom = from - query.length - 1;
    const slashTo = from;
    const coords = editor.view.coordsAtPos(from);
    const { x, y } = clampSlashMenuPosition(
      coords.left,
      coords.bottom,
      window.innerWidth,
      window.innerHeight,
    );

    setSlashMenu((previous) => {
      const sameAnchor =
        previous &&
        previous.from === slashFrom &&
        previous.to === slashTo &&
        previous.requiredType === requiredType;

      return {
        query,
        from: slashFrom,
        to: slashTo,
        x,
        y,
        requiredType,
        selectedIndex: sameAnchor ? previous.selectedIndex : 0,
      };
    });
  }, [editor, methodBankItems.length]);

  useEffect(() => {
    if (!editor) {
      return;
    }

    refreshSlashMenu();

    const handleSlashStateChange = () => {
      refreshSlashMenu();
    };

    editor.on("update", handleSlashStateChange);
    editor.on("selectionUpdate", handleSlashStateChange);

    return () => {
      editor.off("update", handleSlashStateChange);
      editor.off("selectionUpdate", handleSlashStateChange);
    };
  }, [editor, refreshSlashMenu]);

  useEffect(() => {
    if (!editor || editor.isDestroyed || !slashMenu) {
      return;
    }

    // Capture the DOM node now: cleanup may run after editor unmount.
    let dom: HTMLElement | null = null;
    try {
      dom = editor.view.dom as HTMLElement;
    } catch {
      return;
    }
    if (!dom) {
      return;
    }

    const handleSlashKeydown = (event: KeyboardEvent) => {
      const suggestions = getSlashSuggestions(slashMenu.requiredType, slashMenu.query);
      if (suggestions.length === 0) {
        if (event.key === "Escape") {
          event.preventDefault();
          setSlashMenu(null);
        }
        return;
      }

      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSlashMenu((previous) => {
          if (!previous) return previous;
          return {
            ...previous,
            selectedIndex: (previous.selectedIndex + 1) % suggestions.length,
          };
        });
        return;
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSlashMenu((previous) => {
          if (!previous) return previous;
          return {
            ...previous,
            selectedIndex: previous.selectedIndex <= 0 ? suggestions.length - 1 : previous.selectedIndex - 1,
          };
        });
        return;
      }

      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        const selected = suggestions[Math.min(slashMenu.selectedIndex, suggestions.length - 1)] || suggestions[0];
        if (selected) {
          insertMethodFromSlash(selected);
        }
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        setSlashMenu(null);
      }
    };

    dom.addEventListener("keydown", handleSlashKeydown, true);

    return () => {
      dom?.removeEventListener("keydown", handleSlashKeydown, true);
    };
  }, [editor, getSlashSuggestions, insertMethodFromSlash, slashMenu]);

  const handleEditorDragOver = useCallback(
    (event: React.DragEvent) => {
      if (!lessonEditorDragDropEnabled) {
        return;
      }

      if (
        draggedMaterial ||
        draggedMethod ||
        hasMaterialDropData(event.dataTransfer) ||
        hasMethodDropData(event.dataTransfer)
      ) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setIsEditorDropActive(true);
      } else {
        setIsEditorDropActive(false);
      }
    },
    [draggedMaterial, draggedMethod, lessonEditorDragDropEnabled],
  );

  const handleEditorDragLeave = useCallback((event: React.DragEvent) => {
    if (!lessonEditorDragDropEnabled) {
      return;
    }

    const surface = editorSurfaceRef.current;
    if (!surface) {
      setIsEditorDropActive(false);
      return;
    }

    const rect = surface.getBoundingClientRect();
    const outsideSurface =
      event.clientX <= rect.left ||
      event.clientX >= rect.right ||
      event.clientY <= rect.top ||
      event.clientY >= rect.bottom;

    if (outsideSurface) {
      setIsEditorDropActive(false);
    }
  }, [editorSurfaceRef, lessonEditorDragDropEnabled]);

  const insertMethodTextAtSelection = useCallback(
    (
      payload: MethodDropPayload,
      clientX?: number,
      clientY?: number,
    ): boolean => {
      if (!editor) {
        return false;
      }

      const rowTargetPos = resolveCurrentRowColumnInsertPos(
        editor.state,
        () => TARGET_COLUMN_BY_METHOD_TYPE[payload.type],
      );
      const { targetPos, isInsideTableCell } = resolveEditorDropTarget(
        editor,
        rowTargetPos,
        clientX,
        clientY,
      );

      editor.chain().focus().setTextSelection(targetPos).run();

      const textToInsert = `${payload.title} `;
      logDebug(
        "editor",
        "method-drop-target",
        `${payload.type} pos=${targetPos} tableCell=${String(isInsideTableCell)} x=${String(clientX)} y=${String(clientY)}`,
      );

      const didInsert = editor
        .chain()
        .focus()
        .insertContentAt(targetPos, textToInsert)
        .run();

      if (!didInsert) {
        return editor.chain().focus().insertContent(textToInsert).run();
      }

      return didInsert;
    },
    [editor, logDebug],
  );

  const insertDroppedMethod = useCallback(
    (dataTransfer: DataTransfer, clientX?: number, clientY?: number): boolean => {
      if (!editor) {
        logDebug("editor", "method-drop-insert-skip", "editor missing");
        return false;
      }

      const payload = getMethodDropPayload(dataTransfer) || draggedMethod;
      if (!payload) {
        logDebug("editor", "method-drop-payload-missing", `types=${Array.from(dataTransfer.types || []).join(",")}`);
        return false;
      }

      const didInsert = insertMethodTextAtSelection(payload, clientX, clientY);
      if (!didInsert) {
        logDebug("editor", "method-drop-insert-failed", `${payload.type}:${payload.title}`);
        return false;
      }

      logDebug("editor", "method-drop-insert-success", `${payload.type}:${payload.title}`);
      setDraggedMethod(null);
      return true;
    },
    [draggedMethod, editor, insertMethodTextAtSelection, logDebug],
  );

  const handleInsertMethod = useCallback(
    (entry: MethodBankItem) => {
      if (!editor || !isSelectionInLessonTableBody(editor.state)) {
        logDebug("editor", "method-double-click-skipped", "cursor-not-inside-lesson-table-body-row");
        return;
      }

      const payload: MethodDropPayload = {
        id: entry.id,
        type: entry.type,
        title: entry.title,
        summary: entry.summary,
        duration: entry.duration,
      };

      const didInsert = insertMethodTextAtSelection(payload);
      if (didInsert) {
        logDebug("editor", "method-click-insert", `${entry.type}:${entry.title}`);
        editor.view.focus();
      }
    },
    [editor, insertMethodTextAtSelection, logDebug],
  );

  const insertMaterialLinkAtSelection = useCallback(
    (
      payload: MaterialDropPayload,
      clientX?: number,
      clientY?: number,
    ): boolean => {
      if (!editor || payload.itemType === "folder") {
        return false;
      }

      const fileName = payload.relativePath.split("/").pop() || payload.relativePath;
      const materialRowTargetPos = resolveCurrentRowColumnInsertPos(
        editor.state,
        (cellCount) => cellCount - 1,
      );
      const { targetPos, isInsideTableCell } = resolveEditorDropTarget(
        editor,
        materialRowTargetPos,
        clientX,
        clientY,
      );

      editor.chain().focus().setTextSelection(targetPos).run();

      const materialNode = {
        type: "materialLink",
        attrs: {
          fileName,
          filePath: payload.relativePath,
          itemType: payload.itemType,
        },
      };

      const inlineContent = [materialNode, { type: "text", text: " " }];
      const blockContent = [
        {
          type: "paragraph",
          content: [materialNode],
        },
        { type: "paragraph" },
      ];

      logDebug(
        "editor",
        "drop-target",
        `pos=${targetPos} tableCell=${String(isInsideTableCell)} x=${String(clientX)} y=${String(clientY)}`,
      );

      const didInsertInline = editor
        .chain()
        .focus()
        .insertContentAt(targetPos, inlineContent)
        .run();

      if (didInsertInline) {
        return true;
      }

      const didInsert = editor
        .chain()
        .focus()
        .insertContentAt(targetPos, isInsideTableCell ? inlineContent : blockContent)
        .run();

      if (!didInsert) {
        return editor.chain().focus().insertContent(`[Material] ${payload.relativePath}`).run();
      }

      return didInsert;
    },
    [editor, logDebug],
  );

  const insertDroppedMaterial = useCallback(
    (dataTransfer: DataTransfer, clientX?: number, clientY?: number): boolean => {
      if (!editor) {
        logDebug("editor", "drop-insert-skip", "editor missing");
        return false;
      }

      const payload =
        getMaterialDropPayload(dataTransfer) ||
        (draggedMaterial
          ? {
              relativePath: draggedMaterial.relativePath,
              itemType: draggedMaterial.isDirectory ? "folder" : "file",
            }
          : null);
      if (!payload) {
        logDebug("editor", "drop-payload-missing", `types=${Array.from(dataTransfer.types || []).join(",")}`);
        return false;
      }

      logDebug("editor", "drop-payload", `${payload.relativePath} (${payload.itemType})`);

      const didInsert = insertMaterialLinkAtSelection(payload, clientX, clientY);
      if (!didInsert) {
        logDebug("editor", "drop-insert-failed", payload.relativePath);
        return false;
      }

      logDebug("editor", "drop-insert-success", payload.relativePath);
      setDraggedMaterial(null);
      return true;
    },
    [draggedMaterial, editor, insertMaterialLinkAtSelection, setDraggedMaterial, logDebug],
  );

  const handleEditorDrop = useCallback(
    (event: React.DragEvent) => {
      if (!lessonEditorDragDropEnabled || !editor) {
        return;
      }

      const isMethodDrop = !!draggedMethod || hasMethodDropData(event.dataTransfer);
      const isMaterialDrop = !!draggedMaterial || hasMaterialDropData(event.dataTransfer);
      if (!isMethodDrop && !isMaterialDrop) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      setIsEditorDropActive(false);

      if (isMethodDrop) {
        if (!insertDroppedMethod(event.dataTransfer, event.clientX, event.clientY)) {
          logDebug("editor", "method-drop-react-handler-skip", "insertDroppedMethod returned false");
        }
        return;
      }

      if (!insertDroppedMaterial(event.dataTransfer, event.clientX, event.clientY)) {
        logDebug("editor", "drop-react-handler-skip", "insertDroppedMaterial returned false");
      }
    },
    [draggedMaterial, draggedMethod, editor, insertDroppedMaterial, insertDroppedMethod, lessonEditorDragDropEnabled, logDebug],
  );

  useEffect(() => {
    if (!editor || !lessonEditorDragDropEnabled) {
      return;
    }

    const dom = editor.view.dom;

    const onNativeDragOver = (event: DragEvent) => {
      if (!event.dataTransfer) return;

      if (
        draggedMaterial ||
        draggedMethod ||
        hasMaterialDropData(event.dataTransfer) ||
        hasMethodDropData(event.dataTransfer)
      ) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }
    };

    const onNativeDrop = (event: DragEvent) => {
      if (!event.dataTransfer) return;

      const isMethodDrop = !!draggedMethod || hasMethodDropData(event.dataTransfer);
      const isMaterialDrop = !!draggedMaterial || hasMaterialDropData(event.dataTransfer);
      if (!isMethodDrop && !isMaterialDrop) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      setIsEditorDropActive(false);

      if (isMethodDrop) {
        if (!insertDroppedMethod(event.dataTransfer, event.clientX, event.clientY)) {
          logDebug("editor", "method-drop-native-handler-skip", "insertDroppedMethod returned false");
        }
        return;
      }

      if (!insertDroppedMaterial(event.dataTransfer, event.clientX, event.clientY)) {
        logDebug("editor", "drop-native-handler-skip", "insertDroppedMaterial returned false");
      }
    };

    dom.addEventListener("dragover", onNativeDragOver, true);
    dom.addEventListener("drop", onNativeDrop, true);

    return () => {
      dom.removeEventListener("dragover", onNativeDragOver, true);
      dom.removeEventListener("drop", onNativeDrop, true);
    };
  }, [draggedMaterial, draggedMethod, editor, insertDroppedMaterial, insertDroppedMethod, lessonEditorDragDropEnabled, logDebug]);

  useEffect(() => {
    if (!editor || !lessonEditorDragDropEnabled) {
      return;
    }

    const onWindowDragOver = (event: DragEvent) => {
      const activeMaterialDrag = useAppStore.getState().draggedMaterial;
      if (!activeMaterialDrag && !draggedMethod) {
        return;
      }

      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "copy";
      }
    };

    const onWindowDrop = (event: DragEvent) => {
      const activeMaterialDrag = useAppStore.getState().draggedMaterial;
      const activeMethodDrag = draggedMethod;
      if (!activeMaterialDrag && !activeMethodDrag) {
        return;
      }

      const surface = editorSurfaceRef.current;
      if (!surface) return;

      const rect = surface.getBoundingClientRect();
      const isInsideSurface =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom;

      if (!isInsideSurface) {
        logDebug("editor", "drop-window-outside", `x=${event.clientX},y=${event.clientY}`);
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      setIsEditorDropActive(false);

      if (activeMethodDrag) {
        const didInsertMethod = insertMethodTextAtSelection(activeMethodDrag, event.clientX, event.clientY);
        if (didInsertMethod) {
          logDebug("editor", "method-drop-window-success", `${activeMethodDrag.type}:${activeMethodDrag.title}`);
          setDraggedMethod(null);
        } else {
          logDebug("editor", "method-drop-window-failed", `${activeMethodDrag.type}:${activeMethodDrag.title}`);
        }
        return;
      }

      const payload =
        (event.dataTransfer && getMaterialDropPayload(event.dataTransfer)) ||
        {
          relativePath: activeMaterialDrag!.relativePath,
          itemType: activeMaterialDrag!.isDirectory ? "folder" : "file",
        };

      const didInsert = insertMaterialLinkAtSelection(payload, event.clientX, event.clientY);
      if (didInsert) {
        logDebug("editor", "drop-window-success", payload.relativePath);
        setDraggedMaterial(null);
      } else {
        logDebug("editor", "drop-window-failed", payload.relativePath);
      }
    };

    window.addEventListener("dragover", onWindowDragOver, true);
    window.addEventListener("drop", onWindowDrop, true);

    return () => {
      window.removeEventListener("dragover", onWindowDragOver, true);
      window.removeEventListener("drop", onWindowDrop, true);
    };
  }, [draggedMethod, editor, editorSurfaceRef, insertMaterialLinkAtSelection, insertMethodTextAtSelection, lessonEditorDragDropEnabled, setDraggedMaterial, logDebug]);

  useEffect(() => {
    if (!editor || !pendingMaterialDrop) {
      return;
    }

    const { clientX, clientY, relativePath, isDirectory } = pendingMaterialDrop;
    const shouldInsertAtCursor = clientX < 0 || clientY < 0;

    if (shouldInsertAtCursor) {
      const didInsert = insertMaterialLinkAtSelection({
        relativePath,
        itemType: isDirectory ? "folder" : "file",
      });

      logDebug(
        "editor",
        didInsert ? "double-click-insert-success" : "double-click-insert-failed",
        relativePath,
      );

      if (didInsert) {
        setDraggedMaterial(null);
      }

      setPendingMaterialDrop(null);
      return;
    }

    const surface = editorSurfaceRef.current;
    if (!surface) {
      setPendingMaterialDrop(null);
      return;
    }

    const rect = surface.getBoundingClientRect();
    const isInsideSurface =
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom;

    if (!isInsideSurface) {
      logDebug("editor", "drag-end-fallback-outside", `${relativePath} | x=${clientX},y=${clientY}`);
      setPendingMaterialDrop(null);
      return;
    }

    const didInsert = insertMaterialLinkAtSelection(
      {
        relativePath,
        itemType: isDirectory ? "folder" : "file",
      },
      clientX,
      clientY,
    );

    logDebug(
      "editor",
      didInsert ? "drag-end-fallback-success" : "drag-end-fallback-failed",
      relativePath,
    );

    if (didInsert) {
      setDraggedMaterial(null);
    }

    setPendingMaterialDrop(null);
  }, [editor, editorSurfaceRef, pendingMaterialDrop, insertMaterialLinkAtSelection, setPendingMaterialDrop, setDraggedMaterial, logDebug]);

  const slashSuggestions = slashMenu
    ? getSlashSuggestions(slashMenu.requiredType, slashMenu.query)
    : [];

  return {
    methodBankItems,
    methodBankLoading,
    methodBankError,
    slashMenu,
    setSlashMenu,
    slashSuggestions,
    insertMethodFromSlash,
    handleInsertMethod,
    handleEditorDragOver,
    handleEditorDragLeave,
    handleEditorDrop,
  };
}
