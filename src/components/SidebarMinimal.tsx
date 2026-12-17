import { useState, useCallback, useMemo, type ReactNode } from "react";
import { GripVertical } from "lucide-react";
import {
  FolderOpen,
  FileText,
  Network,
  PanelLeft,
  FolderPlus,
  ChevronRight,
  Pencil,
  Copy,
  Trash2,
  Move,
  Plus,
  RotateCcw,
} from "lucide-react";
import { Eye, ExternalLink, FolderOpen as FolderRevealIcon } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { join } from "@tauri-apps/api/path";
import { exists } from "@tauri-apps/plugin-fs";
import { ask } from "@tauri-apps/plugin-dialog";
import { useAppStore, type MaterialEntry, type VaultRoot } from "../store";
import { useShallow } from "zustand/react/shallow";
import { useTranslation } from "../i18n/useTranslation";
import { MiniCalendar } from "./MiniCalendar";
import { SettingsModal } from "./SettingsModal";
import { Dialog } from "./ui/Dialog";
import { Button } from "./ui/Button";
import { ContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { useContextMenu } from "./useContextMenu";
import { MaterialPreviewModal } from "./MaterialPreviewModal";
import { VaultItemPreviewModal } from "./VaultItemPreviewModal";
import { stripTrashEntryName, type TrashSection } from "../utils/trash";
import { isValidVaultEntryName } from "../utils/lessonFileName";
import { FolderIcon, LessonIcon, MindmapIcon } from "./sidebar/SidebarIcons";
import {
  buildUnifiedTreeData,
  computeSidebarSearchResults,
  getVaultFolderPath,
  vaultItemOrderKey,
  type PanelType,
  type UnifiedNode,
} from "./sidebar/sidebarTreeSearch";
import { useSidebarMouseDrag } from "./sidebar/useSidebarMouseDrag";
import { SidebarRail } from "./sidebar/SidebarRail";
import { SidebarSearchPanel } from "./sidebar/SidebarSearchPanel";
import { SidebarRecentPanel } from "./sidebar/SidebarRecentPanel";
import { SidebarTrashPanel } from "./sidebar/SidebarTrashPanel";

export function SidebarMinimal() {
  const {
    vaultPath,
    lessonTree,
    mindmapTree,
    openLesson,
    openMindmap,
    createNewLesson,
    createNewMindmap,
    createVaultFolder,
    activeFilePath,
    expandedMaterialFolders,
    setExpandedMaterialFolders,
    renameVaultPath,
    moveVaultPath,
    deleteVaultPath,
    duplicateVaultPath,
    recents,
    clearRecents,
    trashEntries,
    restoreTrashEntry,
    permanentlyDeleteTrashEntry,
    materials,
    addMaterialFiles,
    addMaterialDirectory,
    deleteMaterialEntry,
    renameMaterialEntry,
    setDraggedMaterial,
    setPendingMaterialDrop,
    currentView,
    lessonSearchIndex,
    lessonTopicIndex,
    mindmapSearchIndex,
    vaultItemOrder,
    setVaultItemOrder,
    sidebarOpen: pushPanelOpen,
    setSidebarOpen: setPushPanelOpen,
  } = useAppStore(
    useShallow((s) => ({
      vaultPath: s.vaultPath,
      lessonTree: s.lessonTree,
      mindmapTree: s.mindmapTree,
      openLesson: s.openLesson,
      openMindmap: s.openMindmap,
      createNewLesson: s.createNewLesson,
      createNewMindmap: s.createNewMindmap,
      createVaultFolder: s.createVaultFolder,
      activeFilePath: s.activeFilePath,
      expandedMaterialFolders: s.expandedMaterialFolders,
      setExpandedMaterialFolders: s.setExpandedMaterialFolders,
      renameVaultPath: s.renameVaultPath,
      moveVaultPath: s.moveVaultPath,
      deleteVaultPath: s.deleteVaultPath,
      duplicateVaultPath: s.duplicateVaultPath,
      recents: s.recents,
      clearRecents: s.clearRecents,
      trashEntries: s.trashEntries,
      restoreTrashEntry: s.restoreTrashEntry,
      permanentlyDeleteTrashEntry: s.permanentlyDeleteTrashEntry,
      materials: s.materials,
      addMaterialFiles: s.addMaterialFiles,
      addMaterialDirectory: s.addMaterialDirectory,
      deleteMaterialEntry: s.deleteMaterialEntry,
      renameMaterialEntry: s.renameMaterialEntry,
      setDraggedMaterial: s.setDraggedMaterial,
      setPendingMaterialDrop: s.setPendingMaterialDrop,
      currentView: s.currentView,
      lessonSearchIndex: s.lessonSearchIndex,
      lessonTopicIndex: s.lessonTopicIndex,
      mindmapSearchIndex: s.mindmapSearchIndex,
      vaultItemOrder: s.vaultItemOrder,
      setVaultItemOrder: s.setVaultItemOrder,
      sidebarOpen: s.sidebarOpen,
      setSidebarOpen: s.setSidebarOpen,
    })),
  );

  const { t } = useTranslation();

  // Panel state
  const [activePanel, setActivePanel] = useState<PanelType>("explorer");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [fileSelectionActive, setFileSelectionActive] = useState(false);
  const [newFolderModalOpen, setNewFolderModalOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [expandedTrashSections, setExpandedTrashSections] = useState<Record<string, boolean>>({});
  const [expandedMaterials, setExpandedMaterials] = useState<Record<string, boolean>>({});
  const [materialsImportBusy, setMaterialsImportBusy] = useState(false);
  const [renameModal, setRenameModal] = useState<{
    roots: VaultRoot[]; // apply rename to each root that contains this path
    relativePath: string;
    currentName: string;
    isDirectory: boolean;
    material?: boolean; // materials are renamed via renameMaterialEntry, not renameVaultPath
  } | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const {
    dragOverFolder,
    setDragOverFolder,
    vaultItemDragActive,
    sidebarDropIndicator,
    vaultDragPayloadRef,
    startSidebarMouseDrag,
  } = useSidebarMouseDrag({
    moveVaultPath,
    setVaultItemOrder,
  });
  const ctxMenu = useContextMenu();

  // Build a flat list of all folders for "Move to..." submenu
  const allFolders = useMemo(() => {
    const result: Array<{ root: VaultRoot; relativePath: string; label: string }> = [];
    const walk = (entries: MaterialEntry[], root: VaultRoot, depth: number) => {
      for (const e of entries) {
        if (e.isDirectory) {
          result.push({
            root,
            relativePath: e.relativePath,
            label: `${"  ".repeat(depth)}${e.name}`,
          });
          walk(e.children, root, depth + 1);
        }
      }
    };
    result.push({ root: "Lesson Plans", relativePath: "", label: `${t('sidebar.sections.lessonPlans')} (root)` });
    walk(lessonTree, "Lesson Plans", 1);
    result.push({ root: "Mindmaps", relativePath: "", label: `${t('sidebar.sections.mindmaps')} (root)` });
    walk(mindmapTree, "Mindmaps", 1);
    return result;
  }, [lessonTree, mindmapTree, t]);

  // Open rename modal for a single-root file
  const openRename = useCallback((root: VaultRoot, relativePath: string, isDirectory: boolean) => {
    const segs = relativePath.split("/").filter(Boolean);
    const name = segs[segs.length - 1] || "";
    const stem = !isDirectory && name.toLowerCase().endsWith(".json")
      ? name.replace(/\.json$/i, "")
      : name;
    setRenameInput(stem);
    setRenameModal({ roots: [root], relativePath, currentName: name, isDirectory });
  }, []);

  // Open rename for a unified folder (rename across all source roots)
  const openRenameUnified = useCallback((node: UnifiedNode) => {
    const segs = node.relativePath.split("/").filter(Boolean);
    const name = segs[segs.length - 1] || "";
    setRenameInput(name);
    setRenameModal({ roots: node.roots, relativePath: node.relativePath, currentName: name, isDirectory: true });
  }, []);

  const submitRename = useCallback(async () => {
    if (!renameModal || !vaultPath) return;
    const newName = renameInput.trim();
    if (renameModal.material) {
      await renameMaterialEntry(renameModal.relativePath, newName);
    } else {
      if (!isValidVaultEntryName(newName)) {
        alert(t("alerts.nameEmptyOrSeparators"));
        return;
      }

      const segs = renameModal.relativePath.split("/").filter(Boolean);
      if (segs.length === 0) {
        setRenameModal(null);
        setRenameInput("");
        return;
      }
      const lastSeg = segs[segs.length - 1];
      const isJson = lastSeg.toLowerCase().endsWith(".json");
      const finalName =
        isJson && !newName.toLowerCase().endsWith(".json") ? `${newName}.json` : newName;
      const parentSegs = segs.slice(0, -1);

      // Preflight every root before renaming any of them. This avoids a
      // partial rename when one root already contains the target name.
      const rootsToRename: VaultRoot[] = [];
      for (const r of renameModal.roots) {
        const oldPath = await join(vaultPath, r, ...segs);
        if (!(await exists(oldPath))) {
          continue;
        }
        const newPath = await join(vaultPath, r, ...parentSegs, finalName);
        if (await exists(newPath)) {
          alert(
            t("alerts.itemNameExistsInRoot", {
              name: finalName,
              root: r,
            }),
          );
          return;
        }
        rootsToRename.push(r);
      }

      for (const r of rootsToRename) {
        await renameVaultPath(r, renameModal.relativePath, newName);
      }
    }
    setRenameModal(null);
    setRenameInput("");
  }, [
    renameModal,
    renameInput,
    renameMaterialEntry,
    renameVaultPath,
    vaultPath,
    t,
  ]);

  // Build context menu entries for a file
  const buildFileMenu = useCallback(
    (root: VaultRoot, relativePath: string): ContextMenuEntry[] => {
      const isLesson = root === "Lesson Plans";
      return [
        {
          label: t('sidebar.contextMenu.open'),
          icon: <FolderOpen className="w-4 h-4" />,
          onClick: () => {
            if (isLesson) openLesson(relativePath);
            else openMindmap(relativePath);
          },
        },
        {
          label: t('sidebar.contextMenu.preview'),
          icon: <Eye className="w-4 h-4" />,
          onClick: () => {
            setVaultPreview({ type: isLesson ? "lesson" : "mindmap", relativePath });
          },
        },
        {
          label: t('sidebar.contextMenu.rename'),
          icon: <Pencil className="w-4 h-4" />,
          onClick: () => openRename(root, relativePath, false),
        },
        {
          label: t('sidebar.contextMenu.duplicate'),
          icon: <Copy className="w-4 h-4" />,
          onClick: () => duplicateVaultPath(root, relativePath),
        },
        {
          label: t('sidebar.contextMenu.moveToFolder'),
          icon: <Move className="w-4 h-4" />,
          submenu: allFolders
            .filter((f) => f.root === root)
            .map((f) => ({
              label: f.label,
              onClick: () => moveVaultPath(root, relativePath, f.relativePath),
            })),
        },
        { type: "divider" },
        {
          label: t('sidebar.contextMenu.moveToTrash'),
          icon: <Trash2 className="w-4 h-4" />,
          danger: true,
          onClick: () => deleteVaultPath(root, relativePath, false),
        },
      ];
    },
    [openLesson, openMindmap, openRename, duplicateVaultPath, moveVaultPath, deleteVaultPath, allFolders, t],
  );

  // Build context menu entries for a unified folder (applies ops across all
  // source roots that contain this folder).
  const buildFolderMenu = useCallback(
    (node: UnifiedNode): ContextMenuEntry[] => {
      const path = node.relativePath;
      const roots = node.roots;
      return [
        {
          label: t('sidebar.contextMenu.newLessonHere'),
          icon: <FileText className="w-4 h-4" />,
          onClick: () => createNewLesson(undefined, path),
        },
        {
          label: t('sidebar.contextMenu.newMindmapHere'),
          icon: <Network className="w-4 h-4" />,
          onClick: () => createNewMindmap(path),
        },
        {
          label: t('sidebar.contextMenu.newSubfolder'),
          icon: <FolderPlus className="w-4 h-4" />,
          onClick: () => {
            setSelectedFolder(path);
            setFileSelectionActive(false);
            setNewFolderName("");
            setNewFolderModalOpen(true);
          },
        },
        { type: "divider" },
        {
          label: t('sidebar.contextMenu.renameFolder'),
          icon: <Pencil className="w-4 h-4" />,
          onClick: () => openRenameUnified(node),
        },
        {
          label: t('sidebar.contextMenu.moveToFolder'),
          icon: <Move className="w-4 h-4" />,
          submenu: allFolders
            .filter((f) => f.relativePath !== path && !f.relativePath.startsWith(path + "/"))
            .map((f) => ({
              label: f.label,
              onClick: () => {
                roots.forEach((r) => moveVaultPath(r, path, f.relativePath));
              },
            })),
        },
        { type: "divider" },
        {
          label: t('sidebar.contextMenu.deleteFolder'),
          icon: <Trash2 className="w-4 h-4" />,
          danger: true,
          onClick: () => {
            roots.forEach((r) => deleteVaultPath(r, path, true));
          },
        },
      ];
    },
    [createNewLesson, createNewMindmap, openRenameUnified, moveVaultPath, deleteVaultPath, allFolders, t],
  );

  const unifiedTree = useMemo(
    () => buildUnifiedTreeData(lessonTree, mindmapTree, vaultItemOrder),
    [lessonTree, mindmapTree, vaultItemOrder],
  );

  const searchResults = useMemo(
    () =>
      computeSidebarSearchResults({
        searchQuery,
        lessonTree,
        mindmapTree,
        materials,
        trashEntries,
        lessonSearchIndex,
        mindmapSearchIndex,
      }),
    [
      searchQuery,
      lessonTree,
      mindmapTree,
      materials,
      trashEntries,
      lessonSearchIndex,
      mindmapSearchIndex,
    ],
  );

  // selectedFolder is now just the unified folder path (e.g. "History+/Math").
  // Empty string means root.
  const selectedSub = selectedFolder ?? undefined;

  // Open inline folder creation modal
  const handleCreateFolder = useCallback(() => {
    setNewFolderName("");
    setNewFolderModalOpen(true);
  }, []);

  const submitNewFolder = useCallback(async () => {
    const name = newFolderName.trim();
    if (!name) return;
    // Create the folder in BOTH roots so it's a true unified folder.
    const subPath = selectedSub ? `/${selectedSub}` : "";
    await createVaultFolder(name, `Lesson Plans${subPath}`);
    await createVaultFolder(name, `Mindmaps${subPath}`);
    setNewFolderModalOpen(false);
    setNewFolderName("");
  }, [createVaultFolder, selectedSub, newFolderName]);

  // Create lesson/mindmap inside the currently selected folder.
  const handleCreateLesson = useCallback(() => {
    createNewLesson(undefined, selectedSub);
  }, [createNewLesson, selectedSub]);

  const handleCreateMindmap = useCallback(() => {
    createNewMindmap(selectedSub);
  }, [createNewMindmap, selectedSub]);

  // Handle panel switching
  const handlePanelSwitch = useCallback((panel: PanelType) => {
    if (activePanel === panel && pushPanelOpen) {
      setPushPanelOpen(false);
    } else {
      setActivePanel(panel);
      setPushPanelOpen(true);
    }
  }, [activePanel, pushPanelOpen, setPushPanelOpen]);

  // Toggle folder expansion
  const toggleFolder = (folderPath: string) => {
    setExpandedMaterialFolders({
      ...expandedMaterialFolders,
      [folderPath]: !expandedMaterialFolders[folderPath],
    });
  };

  const renderSidebarDropLine = (
    folderPath: string,
    index: number,
    placement: "top" | "bottom" = "top",
  ) => {
    if (
      sidebarDropIndicator?.folderPath !== folderPath ||
      sidebarDropIndicator.index !== index
    ) {
      return null;
    }

    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-2 right-2 z-10 h-[2px] rounded-full"
        style={{
          top: placement === "top" ? "-3px" : undefined,
          bottom: placement === "bottom" ? "-3px" : undefined,
          background: "var(--tp-accent)",
        }}
      />
    );
  };

  // Recursive render of a UnifiedNode tree branch
  const renderUnifiedNode = (node: UnifiedNode, depth: number): ReactNode => {
    const key = `unified:${node.isDirectory ? "d" : "f"}:${node.relativePath}:${node.fileType ?? ""}`;

    if (node.isDirectory) {
      const isExpanded = !!expandedMaterialFolders[key];
      const isSelected = !fileSelectionActive && selectedFolder === node.relativePath;
      const isDropTarget = dragOverFolder === key;
      return (
        <li key={key}>
          <div
            data-folder-path={node.relativePath}
            data-vault-row
            data-active={isSelected}
            className={`tp-tree-row w-full flex items-center gap-1.5 px-2 py-1.5 text-left cursor-pointer select-none ${
              vaultItemDragActive ? "opacity-60" : ""
            } ${isDropTarget ? "tp-drop-target" : ""}`}
            style={{ paddingLeft: `${8 + depth * 12}px` }}
            onDragEnter={(e) => {
              e.preventDefault();
              setDragOverFolder(key);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (dragOverFolder !== key) setDragOverFolder(key);
            }}
            onDragLeave={(e) => {
              const related = e.relatedTarget as Node | null;
              if (!related || !e.currentTarget.contains(related)) {
                setDragOverFolder(null);
              }
            }}
            onDrop={(e) => {
              handleDropOnUnifiedFolder(e, node.relativePath);
            }}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleFolder(key);
              }}
              className="shrink-0 p-0.5 -m-0.5 rounded hover:bg-black/20 transition-colors"
              title={isExpanded ? t('sidebar.tooltips.collapse') : t('sidebar.tooltips.expand')}
            >
              <ChevronRight
                className={`w-3.5 h-3.5 transition-transform ${isExpanded ? "rotate-90" : ""}`}
              />
            </button>
            <div
              className="flex-1 flex items-center gap-1.5 cursor-pointer"
              onClick={() => {
                setFileSelectionActive(false);
                setSelectedFolder(isSelected ? null : node.relativePath);
              }}
              onContextMenu={(e) => ctxMenu.open(e, buildFolderMenu(node))}
            >
              <FolderIcon expanded={isExpanded} />
              <span className="truncate font-medium">{node.name}</span>
              <span className="ml-auto tp-tree-meta">{node.children.length}</span>
            </div>
          </div>
          {isExpanded && node.children.length > 0 && (
            <ul className="space-y-0.5">
              {node.children.map((child) => renderUnifiedNode(child, depth + 1))}
            </ul>
          )}
        </li>
      );
    }

    // File � split into drag handle + click area so the two gestures don't conflict
    const root: VaultRoot = node.fileType === "mindmap" ? "Mindmaps" : "Lesson Plans";
    const fileFolderPath = getVaultFolderPath(node.relativePath);
    const fileKey = vaultItemOrderKey(root, node.relativePath);
    const fileStem = node.name.replace(/\.json$/i, "");
    const fileLabel =
      node.fileType === "lesson"
        ? (lessonTopicIndex[node.relativePath] || "").trim() || fileStem
        : fileStem;
    const normalizedActivePath = activeFilePath?.replace(/\\/g, "/") ?? "";
    const rootSegment = node.fileType === "mindmap" ? "/Mindmaps/" : "/Lesson Plans/";
    const rootMarkerIndex = normalizedActivePath.lastIndexOf(rootSegment);
    const activeRelativePath =
      rootMarkerIndex >= 0
        ? normalizedActivePath.slice(rootMarkerIndex + rootSegment.length)
        : "";
    const isActive = fileSelectionActive && activeRelativePath === node.relativePath;
    return (
      <li
        key={key}
        className="relative"
        data-vault-file-key={fileKey}
        data-vault-file-folder={fileFolderPath}
      >
        {renderSidebarDropLine(fileFolderPath, node.fileIndex ?? 0)}
        <div
          data-vault-row
          data-active={isActive}
          className={`tp-tree-row w-full flex items-center gap-1.5 px-2 py-1.5 select-none ${
            vaultItemDragActive ? "opacity-60" : ""
          }`}
          style={{ paddingLeft: `${8 + depth * 12}px`, WebkitUserSelect: "none" }}
        >
          {/* Drag handle � onMouseDown starts mouse-based drag (reliable in WKWebView) */}
          <div
            onMouseDown={(e) => startSidebarMouseDrag(e, root, node.relativePath, fileLabel)}
            className="shrink-0 flex items-center justify-center w-4 h-4 cursor-grab active:cursor-grabbing text-gray-600 hover:text-gray-400 transition-colors select-none"
            title={t('sidebar.tooltips.dragToFolder')}
          >
            <GripVertical className="w-3 h-3" />
          </div>
          {/* Clickable area */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              const slash = node.relativePath.lastIndexOf("/");
              setSelectedFolder(slash >= 0 ? node.relativePath.slice(0, slash) : null);
              setFileSelectionActive(true);
              if (node.fileType === "lesson") openLesson(node.relativePath);
              else openMindmap(node.relativePath);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                const slash = node.relativePath.lastIndexOf("/");
                setSelectedFolder(slash >= 0 ? node.relativePath.slice(0, slash) : null);
                setFileSelectionActive(true);
                if (node.fileType === "lesson") openLesson(node.relativePath);
                else openMindmap(node.relativePath);
              }
            }}
            onContextMenu={(e) => ctxMenu.open(e, buildFileMenu(root, node.relativePath))}
            className="flex-1 flex items-center gap-1.5 min-w-0 cursor-pointer"
          >
            {node.fileType === "lesson" ? <LessonIcon /> : <MindmapIcon />}
            <span
              className="truncate"
              title={fileLabel !== fileStem ? fileStem : undefined}
            >
              {fileLabel}
            </span>
          </div>
        </div>
        {node.isLastFile &&
          renderSidebarDropLine(
            fileFolderPath,
            (node.fileIndex ?? 0) + 1,
            "bottom",
          )}
      </li>
    );
  };

  // Drop handler for the unified tree: file moves to the same path under its
  // own root (cross-root moves not supported because schemas differ).
  const handleDropOnUnifiedFolder = useCallback(
    (e: React.DragEvent, folderRelative: string) => {
      e.preventDefault();
      setDragOverFolder(null);
      try {
        // Try custom MIME type first, fall back to text/plain (WKWebView strips custom types),
        // then fall back to the ref set on dragStart.
        let raw = e.dataTransfer.getData("application/teacherpro-vault-item");
        if (!raw) raw = e.dataTransfer.getData("text/plain");
        if (!raw) {
          const refPayload = vaultDragPayloadRef.current;
          vaultDragPayloadRef.current = null;
          if (refPayload) {
            moveVaultPath(refPayload.root, refPayload.relativePath, folderRelative);
          }
          return;
        }
        const payload = JSON.parse(raw) as { root: VaultRoot; relativePath: string };
        vaultDragPayloadRef.current = null;
        moveVaultPath(payload.root, payload.relativePath, folderRelative);
      } catch (err) {
        console.warn("Failed to parse drop payload", err);
      }
    },
    [moveVaultPath, setDragOverFolder, vaultDragPayloadRef],
  );

  // ===== Materials =====
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const [previewRootFolder, setPreviewRootFolder] = useState<"Materials" | "Trash">("Materials");
  const [previewDisplayName, setPreviewDisplayName] = useState<string | undefined>(undefined);
  const openMaterialPreview = useCallback(
    (
      relativePath: string,
      rootFolder: "Materials" | "Trash" = "Materials",
      displayName?: string,
    ) => {
      setPreviewRootFolder(rootFolder);
      setPreviewDisplayName(displayName);
      setPreviewPath(relativePath);
    },
    [],
  );
  // Vault item preview (lessons/mindmaps)
  const [vaultPreview, setVaultPreview] = useState<{
    type: "lesson" | "mindmap";
    relativePath: string;
    rootFolder?: "Trash";
    displayName?: string;
  } | null>(null);

  const resolveMaterialAbsPath = useCallback(
    async (relativePath: string): Promise<string | null> => {
      if (!vaultPath) return null;
      const segs = relativePath.split("/").filter(Boolean);
      return await join(vaultPath, "Materials", ...segs);
    },
    [vaultPath],
  );

  const openMaterialInDefaultApp = useCallback(
    async (relativePath: string) => {
      const fullPath = await resolveMaterialAbsPath(relativePath);
      if (!fullPath) return;
      try {
        const present = await exists(fullPath);
        if (!present) {
          alert(t('sidebar.material.notFound', { path: relativePath }));
          return;
        }
        await invoke("open_file_in_default_app", { path: fullPath });
      } catch (err) {
        console.error("Failed to open material", err);
        alert(t('sidebar.material.couldNotOpen'));
      }
    },
    [resolveMaterialAbsPath, t],
  );

  const revealMaterial = useCallback(
    async (relativePath: string) => {
      const fullPath = await resolveMaterialAbsPath(relativePath);
      if (!fullPath) return;
      try {
        const present = await exists(fullPath);
        if (!present) {
          alert(t('sidebar.material.notFound', { path: relativePath }));
          return;
        }
        await invoke("reveal_item_in_file_manager", { path: fullPath });
      } catch (err) {
        console.error("Failed to reveal material", err);
        alert(t('sidebar.material.couldNotReveal'));
      }
    },
    [resolveMaterialAbsPath, t],
  );

  const handleImportMaterialFiles = useCallback(async () => {
    setMaterialsImportBusy(true);
    try {
      await addMaterialFiles();
    } finally {
      setMaterialsImportBusy(false);
    }
  }, [addMaterialFiles]);

  const handleImportMaterialFolder = useCallback(async () => {
    setMaterialsImportBusy(true);
    try {
      await addMaterialDirectory();
    } finally {
      setMaterialsImportBusy(false);
    }
  }, [addMaterialDirectory]);

  // Insert a material at the editor cursor or as a new mindmap node.
  const insertMaterialAtCursor = useCallback(
    (relativePath: string, isDirectory: boolean) => {
      // Folders are navigation, not document content. Only files may be
      // inserted into lessons or mindmaps.
      if (isDirectory) return;
      if (!activeFilePath) return;
      if (currentView !== "editor" && currentView !== "mindmap") return;
      setPendingMaterialDrop({
        relativePath,
        isDirectory,
        clientX: -1,
        clientY: -1,
      });
      setDraggedMaterial(null);
    },
    [currentView, activeFilePath, setPendingMaterialDrop, setDraggedMaterial],
  );

  // window.confirm is blocked in the Tauri webview (it always returns false),
  // so permanent trash deletes must use the native dialog plugin.
  const confirmPermanentDelete = useCallback(
    async (relativePath: string) => {
      const leaf = relativePath.split("/").filter(Boolean).pop() || relativePath;
      return ask(t('sidebar.trash.permanentConfirm', { name: leaf }), {
        title: t('sidebar.trash.permanentTitle'),
        kind: "warning",
      });
    },
    [t],
  );

  const buildMaterialMenu = useCallback(
    (entry: MaterialEntry): ContextMenuEntry[] => {
      const isFile = !entry.isDirectory;
      const items: ContextMenuEntry[] = [];

      if (isFile) {
        items.push({
          label: t('sidebar.contextMenu.preview'),
          icon: <Eye className="w-4 h-4" />,
          onClick: () => openMaterialPreview(entry.relativePath),
        });
        items.push({
          label: t('sidebar.contextMenu.openInDefaultApp'),
          icon: <ExternalLink className="w-4 h-4" />,
          onClick: () => openMaterialInDefaultApp(entry.relativePath),
        });
      }
      items.push({
        label: t('sidebar.contextMenu.revealInFinder'),
        icon: <FolderRevealIcon className="w-4 h-4" />,
        onClick: () => revealMaterial(entry.relativePath),
      });

      if (isFile && currentView === "editor" && activeFilePath) {
        items.push({ type: "divider" });
        items.push({
          label: t('sidebar.contextMenu.insertAtCursor'),
          icon: <FileText className="w-4 h-4" />,
          onClick: () => insertMaterialAtCursor(entry.relativePath, false),
        });
      }

      items.push({ type: "divider" });
      items.push({
        label: t('sidebar.contextMenu.rename'),
        icon: <Pencil className="w-4 h-4" />,
        onClick: () => {
          const segs = entry.relativePath.split("/").filter(Boolean);
          const name = segs[segs.length - 1] || "";
          // window.prompt is blocked in the Tauri webview � use the shared rename modal.
          setRenameInput(name);
          setRenameModal({
            roots: [],
            relativePath: entry.relativePath,
            currentName: name,
            isDirectory: entry.isDirectory,
            material: true,
          });
        },
      });
      items.push({ type: "divider" });
      items.push({
        label: t('sidebar.contextMenu.moveToTrash'),
        icon: <Trash2 className="w-4 h-4" />,
        danger: true,
        onClick: () => deleteMaterialEntry(entry.relativePath, entry.isDirectory),
      });

      return items;
    },
    [
      currentView,
      activeFilePath,
      insertMaterialAtCursor,
      deleteMaterialEntry,
      openMaterialInDefaultApp,
      openMaterialPreview,
      revealMaterial,
      t,
    ],
  );

  const renderMaterialNode = (entry: MaterialEntry, depth: number): ReactNode => {
    const key = `mat:${entry.relativePath}`;
    if (entry.isDirectory) {
      const isExpanded = !!expandedMaterials[key];
      return (
        <li key={key}>
          <div
            role="button"
            tabIndex={0}
            draggable={false}
            onClick={() =>
              setExpandedMaterials((prev) => ({ ...prev, [key]: !prev[key] }))
            }
            onContextMenu={(e) => ctxMenu.open(e, buildMaterialMenu(entry))}
            className="tp-tree-row w-full flex items-center gap-1.5 px-2 py-1.5 cursor-pointer select-none"
            style={{ paddingLeft: `${8 + depth * 12}px`, WebkitUserSelect: "none" }}
          >
            <ChevronRight
              className={`w-3.5 h-3.5 shrink-0 transition-transform ${isExpanded ? "rotate-90" : ""}`}
            />
            <FolderIcon expanded={isExpanded} />
            <span className="truncate font-medium">{entry.name}</span>
            <span className="ml-auto tp-tree-meta">{entry.children.length}</span>
          </div>
          {isExpanded && entry.children.length > 0 && (
            <ul className="space-y-0.5">
              {entry.children.map((child) => renderMaterialNode(child, depth + 1))}
            </ul>
          )}
        </li>
      );
    }
    return (
      <li key={key}>
        <div
          role="button"
          tabIndex={0}
          draggable={true}
          onClick={() => {
            // Single click expands cell preview behavior � left as no-op for simplicity
          }}
          onDoubleClick={() => insertMaterialAtCursor(entry.relativePath, false)}
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "copy";
            e.dataTransfer.setData(
              "application/teacherpro-material",
              JSON.stringify({ relativePath: entry.relativePath, itemType: "file" }),
            );
            e.dataTransfer.setData("application/teacherpro-file", entry.relativePath);
            e.dataTransfer.setData("text/plain", entry.relativePath);
            setDraggedMaterial({ relativePath: entry.relativePath, isDirectory: false });
          }}
          onDragEnd={() => setDraggedMaterial(null)}
          onContextMenu={(e) => ctxMenu.open(e, buildMaterialMenu(entry))}
          className="tp-tree-row w-full flex items-center gap-1.5 px-2 py-1.5 cursor-pointer truncate select-none"
          style={{ paddingLeft: `${8 + depth * 12 + 14}px`, WebkitUserSelect: "none" }}
          title={t('sidebar.material.tooltip', { name: entry.name })}
        >
          <FileText className="w-4 h-4 shrink-0 text-amber-400/80" />
          <span className="truncate">{entry.name}</span>
        </div>
      </li>
    );
  };

  // Recursive render of trash entries with inline restore/delete buttons
  // Note: entry.relativePath already includes the top-level section name
  // (e.g. "Lesson Plans/file.json"), so we DO NOT prefix it again.
  const renderTrashNode = (entry: MaterialEntry, depth: number, sectionPrefix: string): ReactNode => {
    const key = `trash:${entry.relativePath}`;
    const fullPath = entry.relativePath;
    const trashSection = sectionPrefix as TrashSection;
    const displayName = stripTrashEntryName(entry.name, trashSection);
    // Restore/permanent-delete apply only to top-level trashed entries; nested
    // children are handled by deleting/restoring their top-level folder.
    const isTopLevel = depth === 0;
    if (entry.isDirectory) {
      const isExpanded = !!expandedTrashSections[key];
      return (
        <li key={key}>
          <div
            className="tp-tree-row group w-full flex items-center gap-1.5 px-2 py-1.5 cursor-pointer"
            style={{ paddingLeft: `${8 + depth * 12}px` }}
            onClick={() =>
              setExpandedTrashSections((prev) => ({ ...prev, [key]: !prev[key] }))
            }
            onContextMenu={(e) => {
              if (!isTopLevel) return;
              ctxMenu.open(e, [
                {
                  label: t('sidebar.contextMenu.restore'),
                  icon: <RotateCcw className="w-4 h-4" />,
                  onClick: () => restoreTrashEntry(fullPath, true),
                },
                { type: "divider" },
                {
                  label: t('sidebar.contextMenu.deletePermanently'),
                  icon: <Trash2 className="w-4 h-4" />,
                  danger: true,
                  onClick: async () => {
                    if (await confirmPermanentDelete(fullPath)) {
                      await permanentlyDeleteTrashEntry(fullPath, true);
                    }
                  },
                },
              ]);
            }}
          >
            <ChevronRight
              className={`w-3.5 h-3.5 shrink-0 transition-transform ${isExpanded ? "rotate-90" : ""}`}
            />
            <FolderIcon expanded={isExpanded} />
            <span className="truncate font-medium flex-1">{displayName}</span>
            {isTopLevel && (
              <>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    restoreTrashEntry(fullPath, true);
                  }}
                  title={t('sidebar.contextMenu.restore')}
                  className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 h-6 w-6 inline-flex items-center justify-center rounded text-[var(--tp-t-3)] hover:text-emerald-400 hover:bg-emerald-400/10 transition-all"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (await confirmPermanentDelete(fullPath)) {
                      await permanentlyDeleteTrashEntry(fullPath, true);
                    }
                  }}
                  title={t('sidebar.contextMenu.deletePermanently')}
                  className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 h-6 w-6 inline-flex items-center justify-center rounded text-[var(--tp-t-3)] hover:text-red-400 hover:bg-red-400/10 transition-all"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
            <span className="text-[11px] text-[var(--tp-t-4)] ml-1">{entry.children.length}</span>
          </div>
          {isExpanded && entry.children.length > 0 && (
            <ul className="space-y-0.5">
              {entry.children.map((child) => renderTrashNode(child, depth + 1, sectionPrefix))}
            </ul>
          )}
        </li>
      );
    }
    const isTrashLesson = sectionPrefix === "Lesson Plans";
    const isTrashJson = entry.name.toLowerCase().endsWith(".json");
    return (
      <li key={key}>
        <div
          className="tp-tree-row group w-full flex items-center gap-1.5 px-2 py-1.5 truncate cursor-pointer"
          style={{ paddingLeft: `${8 + depth * 12 + 14}px` }}
          onClick={() => {
            if (isTrashJson) {
              setVaultPreview({
                type: isTrashLesson ? "lesson" : "mindmap",
                relativePath: fullPath,
                rootFolder: "Trash",
                displayName,
              });
            } else {
              openMaterialPreview(fullPath, "Trash", displayName);
            }
          }}
          onContextMenu={(e) => {
            const entries: ContextMenuEntry[] = [];
            if (isTopLevel) {
              entries.push({
                label: t('sidebar.contextMenu.restore'),
                icon: <RotateCcw className="w-4 h-4" />,
                onClick: () => restoreTrashEntry(fullPath, false),
              });
            }
            if (isTrashJson) {
              entries.push({
                label: t('sidebar.contextMenu.previewTrash'),
                icon: <Eye className="w-4 h-4" />,
                onClick: () => {
                  setVaultPreview({
                    type: isTrashLesson ? "lesson" : "mindmap",
                    relativePath: fullPath,
                    rootFolder: "Trash",
                    displayName,
                  });
                },
              });
            }
            if (isTopLevel) {
              entries.push(
                { type: "divider" },
                {
                  label: t('sidebar.contextMenu.deletePermanently'),
                  icon: <Trash2 className="w-4 h-4" />,
                  danger: true,
                  onClick: async () => {
                    if (await confirmPermanentDelete(fullPath)) {
                      await permanentlyDeleteTrashEntry(fullPath, false);
                    }
                  },
                },
              );
            }
            if (entries.length > 0) {
              ctxMenu.open(e, entries);
            }
          }}
        >
          {entry.name.toLowerCase().endsWith(".json") ? (
            sectionPrefix === "Mindmaps" ? <MindmapIcon /> : <LessonIcon />
          ) : (
            <FileText className="w-4 h-4 shrink-0 text-[var(--tp-t-3)]" />
          )}
          <span className="truncate flex-1">{displayName.replace(/\.json$/i, "")}</span>
          {isTopLevel && (
            <>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  restoreTrashEntry(fullPath, false);
                }}
                title={t('sidebar.contextMenu.restore')}
                className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 h-6 w-6 inline-flex items-center justify-center rounded text-[var(--tp-t-3)] hover:text-emerald-400 hover:bg-emerald-400/10 transition-all"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={async (e) => {
                  e.stopPropagation();
                  if (await confirmPermanentDelete(fullPath)) {
                    await permanentlyDeleteTrashEntry(fullPath, false);
                  }
                }}
                title={t('sidebar.contextMenu.deletePermanently')}
                className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 h-6 w-6 inline-flex items-center justify-center rounded text-[var(--tp-t-3)] hover:text-red-400 hover:bg-red-400/10 transition-all"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </li>
    );
  };

  const trashTotalCount = useMemo(() => {
    const count = (entries: MaterialEntry[]): number =>
      entries.reduce((sum, e) => sum + (e.isDirectory ? count(e.children) : 1), 0);
    return count(trashEntries);
  }, [trashEntries]);

  // Render nested vault tree from lessonTree and mindmapTree
  const renderVaultTree = () => {
    const hasAny = lessonTree.length > 0 || mindmapTree.length > 0;
    if (!hasAny) {
      return (
        <li className="px-3 py-6 text-center">
          <p
            className="mx-auto max-w-[220px] text-[var(--tp-font-body-sm)] leading-relaxed"
            style={{ color: "var(--tp-t-3)" }}
          >
            {t("sidebar.empty")}
          </p>
          <Button
            variant="primary"
            size="sm"
            className="mt-3"
            leadingIcon={<FileText className="h-3.5 w-3.5" />}
            onClick={handleCreateLesson}
          >
            {t("sidebar.actions.newLesson")}
          </Button>
        </li>
      );
    }
    return <>{unifiedTree.map((node) => renderUnifiedNode(node, 0))}</>;
  };

  return (
    <>
      <SidebarRail
        activePanel={activePanel}
        pushPanelOpen={pushPanelOpen}
        trashTotalCount={trashTotalCount}
        settingsOpen={settingsOpen}
        onSelectPanel={handlePanelSwitch}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {/* PUSH PANEL - Slides in/out */}
      {vaultPath && (
        <div
          className="print:hidden flex flex-col relative tp-sidebar transition-[width] duration-300 ease-in-out overflow-hidden"
          style={{
            width: pushPanelOpen ? "280px" : "0",
            background: "var(--tp-bg-1)",
            borderRight: "1px solid var(--tp-b-1)",
          }}
        >
          {/* Panel Header */}
          <div
            className="flex items-center justify-between px-4 shrink-0"
            style={{
              height: "56px",
              borderBottom: "1px solid var(--tp-b-1)",
            }}
          >
            <span className="font-semibold text-[15px]" style={{ color: "var(--tp-t-1)" }}>
              {activePanel === "explorer" && t('sidebar.rail.explorer')}
              {activePanel === "search" && t('sidebar.rail.search')}
              {activePanel === "recent" && t('sidebar.rail.recent')}
              {activePanel === "calendar" && t('sidebar.rail.calendar')}
              {activePanel === "trash" && t('sidebar.rail.trash')}
            </span>
            <button
              onClick={() => setPushPanelOpen(false)}
              title={t('sidebar.closePanel')}
              className="tp-chrome-btn h-7 w-7 inline-flex items-center justify-center rounded-md shrink-0"
            >
              <PanelLeft className="h-4 w-4" />
            </button>
          </div>

          {/* EXPLORER PANEL */}
          {activePanel === "explorer" && (
            <>
              {/* Action buttons */}
              <div className="shrink-0 px-3 pt-3 pb-2">
                <div className="flex gap-1.5">
                  <button
                    onClick={handleCreateLesson}
                    title={selectedFolder ? t('sidebar.tooltips.newLesson', { section: selectedFolder }) : t('sidebar.tooltips.newLessonRoot')}
                    className="tp-action-btn flex-1 min-w-0 h-7 inline-flex items-center justify-center gap-1.5 rounded-md text-[12px] font-medium"
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span className="max-w-full truncate">{t('sidebar.actions.newLesson')}</span>
                  </button>
                  <button
                    onClick={handleCreateMindmap}
                    title={selectedFolder ? t('sidebar.tooltips.newMindmap', { section: selectedFolder }) : t('sidebar.tooltips.newMindmapRoot')}
                    className="tp-action-btn flex-1 min-w-0 h-7 inline-flex items-center justify-center gap-1.5 rounded-md text-[12px] font-medium"
                  >
                    <Network className="w-3.5 h-3.5 shrink-0" />
                    <span className="max-w-full truncate">{t('sidebar.actions.newMindmap')}</span>
                  </button>
                  <button
                    onClick={handleCreateFolder}
                    title={selectedFolder ? t('sidebar.tooltips.newFolderIn', { section: selectedFolder }) : t('sidebar.tooltips.newFolderIn', { section: t('sidebar.sections.lessonPlans') })}
                    className="tp-action-btn flex-1 min-w-0 h-7 inline-flex items-center justify-center gap-1.5 rounded-md text-[12px] font-medium"
                  >
                    <FolderPlus className="w-3.5 h-3.5 shrink-0" />
                    <span className="max-w-full truncate">{t('sidebar.actions.newFolder')}</span>
                  </button>
                </div>
              </div>

              {/* Nested Folder Tree (top ~2/3) */}
              <div
                data-explorer-panel
                className="flex-[2] overflow-y-auto py-2 min-h-0"
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest("[data-vault-row]")) {
                    return;
                  }
                  setSelectedFolder(null);
                  setFileSelectionActive(false);
                }}
              >
                <ul className="space-y-0.5 px-2">
                  {renderVaultTree()}
                </ul>
              </div>

              {/* Materials section (bottom ~40%) */}
              <div
                className="shrink-0 flex flex-col min-h-0"
                style={{ borderTop: "1px solid var(--tp-b-1)", flex: "1.5 1 0", maxHeight: "45%" }}
              >
                <div className="shrink-0 px-3 pt-2 pb-1.5 flex items-center justify-between">
                  <span className="text-[11.5px] uppercase tracking-wider font-semibold" style={{ color: "var(--tp-t-4)" }}>
                    {t('sidebar.sections.materials')}
                    {materials.length > 0 && (
                      <span className="ml-1.5 text-[var(--tp-t-3)] font-normal normal-case">
                        · {materials.length}
                      </span>
                    )}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={handleImportMaterialFiles}
                      disabled={materialsImportBusy}
                      title={t('sidebar.tooltips.importFiles')}
                      className="h-6 w-6 inline-flex items-center justify-center rounded text-[var(--tp-t-3)] hover:text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] transition-colors disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={handleImportMaterialFolder}
                      disabled={materialsImportBusy}
                      title={t('sidebar.tooltips.importFolder')}
                      className="h-6 w-6 inline-flex items-center justify-center rounded text-[var(--tp-t-3)] hover:text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] transition-colors disabled:opacity-50"
                    >
                      <FolderPlus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto pb-2">
                  {materials.length === 0 ? (
                    <div className="px-3 py-4 text-center text-[12px]" style={{ color: "var(--tp-t-4)" }}>
                      {t("sidebar.materialsEmpty")}
                    </div>
                  ) : (
                    <ul className="space-y-0.5 px-2">
                      {materials.map((m) => renderMaterialNode(m, 0))}
                    </ul>
                  )}
                </div>
              </div>
            </>
          )}

          {/* SEARCH PANEL */}
          {activePanel === "search" && (
            <SidebarSearchPanel
              searchQuery={searchQuery}
              onSearchQueryChange={setSearchQuery}
              searchResults={searchResults}
              lessonTopicIndex={lessonTopicIndex}
              onOpenLesson={openLesson}
              onOpenMindmap={openMindmap}
              onOpenMaterialPreview={openMaterialPreview}
              onOpenVaultPreview={setVaultPreview}
            />
          )}

          {/* RECENT PANEL */}
          {activePanel === "recent" && (
            <SidebarRecentPanel
              recents={recents}
              lessonTopicIndex={lessonTopicIndex}
              onClearRecents={clearRecents}
              onOpenLesson={openLesson}
              onOpenMindmap={openMindmap}
              onOpenContextMenu={ctxMenu.open}
              buildFileMenu={buildFileMenu}
            />
          )}

          {/* CALENDAR PANEL */}
          {activePanel === "calendar" && (
            <div className="flex-1 overflow-y-auto py-2 px-3">
              <MiniCalendar />
            </div>
          )}

          {/* TRASH PANEL */}
          {activePanel === "trash" && (
            <SidebarTrashPanel
              trashEntries={trashEntries}
              trashTotalCount={trashTotalCount}
              expandedTrashSections={expandedTrashSections}
              onToggleTrashSection={(sectionKey) =>
                setExpandedTrashSections((prev) => ({ ...prev, [sectionKey]: !(prev[sectionKey] ?? true) }))
              }
              onPermanentlyDelete={permanentlyDeleteTrashEntry}
              renderTrashNode={renderTrashNode}
            />
          )}
        </div>
      )}

      {/* No Vault State */}
      {!vaultPath && pushPanelOpen && (
        <div
          className="print:hidden flex flex-col relative tp-sidebar transition-[width] duration-300 ease-in-out overflow-hidden"
          style={{
            width: "280px",
            background: "var(--tp-bg-1)",
            borderRight: "1px solid var(--tp-b-1)",
          }}
        >
          <div className="px-4 pt-5">
            <button
              onClick={useAppStore.getState().openVault}
              className="w-full flex items-center justify-center gap-2 h-8 rounded-md text-[12.5px] font-medium text-white transition-colors"
              style={{ background: "var(--tp-accent)" }}
            >
              <FolderOpen className="w-4 h-4" />
              {t('sidebar.actions.openVault')}
            </button>
            <p className="mt-3 text-[11.5px] leading-[1.5] text-center" style={{ color: "var(--tp-t-3)" }}>
              {t('sidebar.actions.pickVaultFolder')}
            </p>
          </div>
        </div>
      )}

      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />

      <MaterialPreviewModal
        open={!!previewPath}
        relativePath={previewPath}
        rootFolder={previewRootFolder}
        displayName={previewDisplayName}
        onClose={() => {
          setPreviewPath(null);
          setPreviewDisplayName(undefined);
        }}
      />

      <VaultItemPreviewModal
        open={!!vaultPreview}
        itemType={vaultPreview?.type || "lesson"}
        relativePath={vaultPreview?.relativePath || null}
        rootFolder={vaultPreview?.rootFolder}
        displayName={vaultPreview?.displayName}
        onClose={() => setVaultPreview(null)}
      />

      {/* Context Menu */}
      {ctxMenu.menu && (
        <ContextMenu
          x={ctxMenu.menu.x}
          y={ctxMenu.menu.y}
          items={ctxMenu.menu.items}
          onClose={ctxMenu.close}
        />
      )}

      {/* Rename Modal */}
      <Dialog
        open={!!renameModal}
        onClose={() => setRenameModal(null)}
        title={
          renameModal
            ? t(
                renameModal.isDirectory
                  ? "sidebar.renameDialog.folderTitle"
                  : "sidebar.renameDialog.fileTitle",
              )
            : ""
        }
        description={
          renameModal
            ? t("sidebar.renameDialog.currentName", {
                name: renameModal.currentName,
              })
            : undefined
        }
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setRenameModal(null)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={submitRename}
              disabled={!renameInput.trim()}
            >
              {t("common.rename")}
            </Button>
          </>
        }
      >
        <input
          data-autofocus
          type="text"
          value={renameInput}
          onChange={(e) => setRenameInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submitRename();
          }}
          placeholder={t("sidebar.renameDialog.newNamePlaceholder")}
          className="tp-input"
        />
      </Dialog>

      {/* New Folder Modal (Tauri webview blocks window.prompt) */}
      <Dialog
        open={newFolderModalOpen}
        onClose={() => setNewFolderModalOpen(false)}
        title={t("sidebar.createFolderDialog.title")}
        description={
          selectedSub
            ? t("sidebar.createFolderDialog.inside", { name: selectedSub })
            : t("sidebar.createFolderDialog.atVaultRoot")
        }
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setNewFolderModalOpen(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={submitNewFolder}
              disabled={!newFolderName.trim()}
            >
              {t("common.create")}
            </Button>
          </>
        }
      >
        <input
          data-autofocus
          type="text"
          value={newFolderName}
          onChange={(e) => setNewFolderName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submitNewFolder();
          }}
          placeholder={t("sidebar.createFolderDialog.folderNamePlaceholder")}
          className="tp-input"
        />
      </Dialog>
    </>
  );
}
