import { useEffect, type RefObject } from "react";
import type { Edge, Node } from "@xyflow/react";
import {
  Check,
  CheckSquare,
  ClipboardPaste,
  Copy as CopyIcon,
  ExternalLink,
  Eye,
  FolderOpen,
  Pencil,
  Plus,
  Scissors,
  Trash2,
} from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import { buildContextMenuClassName } from "../../utils/contextMenu";
import { EdgeArrowGlyph, EdgeDashGlyph, EdgePathGlyph } from "./MindmapEdgeGlyphs";
import {
  EDGE_COLOR_PRESETS,
  EDGE_DASH_PRESETS,
  EDGE_PATH_STYLE_PRESETS,
  getEdgeArrowMode,
  getEdgeDashStyleId,
  getReadableTextColor,
  NODE_COLOR_PRESETS,
  NODE_SHAPE_PRESETS,
  normalizeEdgePathStyleId,
  normalizeNodeShape,
  type ContextMenuState,
  type EdgeArrowMode,
  type EdgeColorScope,
  type EdgeDashStyleId,
  type EdgePathStyleId,
  type MaterialDropPayload,
  type NodeColorPreset,
  type NodeShapeId,
} from "./mindmapUtils";

interface MindmapContextMenuProps {
  contextMenu: ContextMenuState;
  contextMenuRef: RefObject<HTMLDivElement | null>;
  contextNode: Node | undefined;
  contextMaterialMeta: MaterialDropPayload | null;
  contextEdge: Edge | undefined;
  contextEdgeColor: string;
  contextEdgeSourceOutgoingCount: number;
  hasClipboard: boolean;
  customNodeColor: string;
  setCustomNodeColor: (color: string) => void;
  customEdgeColor: string;
  setCustomEdgeColor: (color: string) => void;
  edgeColorScope: EdgeColorScope;
  setEdgeColorScope: (scope: EdgeColorScope) => void;
  onAdd: () => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onSelectAll: () => void;
  onPreviewMaterial: () => void;
  onOpenMaterial: () => void;
  onRevealMaterial: () => void;
  onRename: () => void;
  onApplyNodeShape: (shape: NodeShapeId) => void;
  onApplyNodeColor: (preset: NodeColorPreset) => void;
  onApplyCustomNodeColor: () => void;
  onDeleteNode: () => void;
  onApplyEdgePathStyle: (id: EdgePathStyleId) => void;
  onApplyEdgeDashStyle: (dashId: EdgeDashStyleId) => void;
  onApplyEdgeArrows: (mode: EdgeArrowMode) => void;
  onApplyEdgeColor: (color: string) => void;
  onApplyCustomEdgeColor: () => void;
  onDeleteEdge: () => void;
}

export function MindmapContextMenu({
  contextMenu,
  contextMenuRef,
  contextNode,
  contextMaterialMeta,
  contextEdge,
  contextEdgeColor,
  contextEdgeSourceOutgoingCount,
  hasClipboard,
  customNodeColor,
  setCustomNodeColor,
  customEdgeColor,
  setCustomEdgeColor,
  edgeColorScope,
  setEdgeColorScope,
  onAdd,
  onCopy,
  onCut,
  onPaste,
  onSelectAll,
  onPreviewMaterial,
  onOpenMaterial,
  onRevealMaterial,
  onRename,
  onApplyNodeShape,
  onApplyNodeColor,
  onApplyCustomNodeColor,
  onDeleteNode,
  onApplyEdgePathStyle,
  onApplyEdgeDashStyle,
  onApplyEdgeArrows,
  onApplyEdgeColor,
  onApplyCustomEdgeColor,
  onDeleteEdge,
}: MindmapContextMenuProps) {
  const { t } = useTranslation();

  const targetKey =
    contextMenu.target.kind === "node"
      ? `node:${contextMenu.target.nodeId}`
      : contextMenu.target.kind === "edge"
        ? `edge:${contextMenu.target.edgeId}`
        : "pane";

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const first = contextMenuRef.current?.querySelector<HTMLElement>(
        '[role="menuitem"]:not(:disabled)',
      );
      (first ?? contextMenuRef.current)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [contextMenuRef, targetKey]);

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const target = event.target as HTMLElement | null;
    if (target?.tagName === "INPUT") return;
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
    );
    if (items.length === 0) return;
    event.preventDefault();
    const activeIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    let nextIndex: number;
    if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = items.length - 1;
    else if (activeIndex < 0) nextIndex = event.key === "ArrowDown" ? 0 : items.length - 1;
    else nextIndex = (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[nextIndex]?.focus();
  };

  const iconGutter = (icon: React.ReactNode) => (
    <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center opacity-80" aria-hidden="true">
      {icon}
    </span>
  );

  const divider = <div className="my-1 h-px bg-[var(--tp-b-1)]" />;
  const sectionLabel = (text: string) => (
    <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--tp-t-4)]">
      {text}
    </div>
  );

  return (
    <div
      ref={contextMenuRef}
      role="menu"
      aria-label="Mindmap context menu"
      tabIndex={-1}
      onKeyDown={handleMenuKeyDown}
      className={buildContextMenuClassName("z-[var(--tp-z-popover)] min-w-[200px]")}
      style={{
        top: contextMenu.y,
        left: contextMenu.x,
        ...(contextMenu.target.kind === "pane" ? {} : { width: 272 }),
      }}
      onClick={(event) => event.stopPropagation()}
    >
      {contextMenu.target.kind !== "edge" && (
        <button
          role="menuitem"
          onClick={onAdd}
          className="w-full text-left px-2.5 h-[28px] text-[13px] text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] rounded-[var(--tp-radius-control)] flex items-center gap-2"
        >
          {iconGutter(<Plus className="w-3.5 h-3.5" />)}
          <span className="truncate">
            {contextMenu.target.kind === "pane"
              ? t("mindmap.contextMenu.addNodeHere")
              : t("mindmap.contextMenu.addLinkedNode")}
          </span>
        </button>
      )}

      {contextMenu.target.kind === "node" && (
        <>
          {divider}
          <button
            role="menuitem"
            onClick={onCut}
            className="w-full text-left px-2.5 h-[28px] text-[13px] text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] rounded-[var(--tp-radius-control)] flex items-center gap-2"
          >
            {iconGutter(<Scissors className="w-3.5 h-3.5" />)}
            <span className="truncate">{t("mindmap.contextMenu.cut")}</span>
          </button>
          <button
            role="menuitem"
            onClick={onCopy}
            className="w-full text-left px-2.5 h-[28px] text-[13px] text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] rounded-[var(--tp-radius-control)] flex items-center gap-2"
          >
            {iconGutter(<CopyIcon className="w-3.5 h-3.5" />)}
            <span className="truncate">{t("mindmap.contextMenu.copy")}</span>
          </button>
        </>
      )}

      {contextMenu.target.kind !== "edge" && hasClipboard && (
        <button
          role="menuitem"
          onClick={onPaste}
          className="w-full text-left px-2.5 h-[28px] text-[13px] text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] rounded-[var(--tp-radius-control)] flex items-center gap-2"
        >
          {iconGutter(<ClipboardPaste className="w-3.5 h-3.5" />)}
          <span className="truncate">{t("mindmap.contextMenu.paste")}</span>
        </button>
      )}

      {contextMenu.target.kind === "pane" && (
        <>
          {divider}
          <button
            role="menuitem"
            onClick={onSelectAll}
            className="w-full text-left px-2.5 h-[28px] text-[13px] text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] rounded-[var(--tp-radius-control)] flex items-center gap-2"
          >
            {iconGutter(<CheckSquare className="w-3.5 h-3.5" />)}
            <span className="truncate">{t("mindmap.contextMenu.selectAll")}</span>
          </button>
        </>
      )}

      {contextMenu.target.kind === "node" && (
        <>
          {divider}
          {contextMaterialMeta ? (
            <>
              <button
                role="menuitem"
                onClick={onPreviewMaterial}
                className="w-full text-left px-2.5 h-[28px] text-[13px] text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] rounded-[var(--tp-radius-control)] flex items-center gap-2"
              >
                {iconGutter(<Eye className="w-3.5 h-3.5" />)}
                <span className="truncate">{t("mindmap.contextMenu.previewMaterial")}</span>
              </button>
              <button
                role="menuitem"
                onClick={onOpenMaterial}
                className="w-full text-left px-2.5 h-[28px] text-[13px] text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] rounded-[var(--tp-radius-control)] flex items-center gap-2"
              >
                {iconGutter(<ExternalLink className="w-3.5 h-3.5" />)}
                <span className="truncate">{t("mindmap.contextMenu.open")}</span>
              </button>
              <button
                role="menuitem"
                onClick={onRevealMaterial}
                className="w-full text-left px-2.5 h-[28px] text-[13px] text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] rounded-[var(--tp-radius-control)] flex items-center gap-2"
              >
                {iconGutter(<FolderOpen className="w-3.5 h-3.5" />)}
                <span className="truncate">{t("mindmap.contextMenu.revealInFileManager")}</span>
              </button>
            </>
          ) : (
            <>
              <button
                role="menuitem"
                onClick={onRename}
                className="w-full text-left px-2.5 h-[28px] text-[13px] text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] rounded-[var(--tp-radius-control)] flex items-center gap-2"
              >
                {iconGutter(<Pencil className="w-3.5 h-3.5" />)}
                <span className="truncate">{t("mindmap.contextMenu.renameNode")}</span>
              </button>

              {divider}

              <div className="px-2 py-1.5">
                {sectionLabel(t("mindmap.contextMenu.nodeShape"))}
                <div className="grid grid-cols-4 gap-1.5">
                  {NODE_SHAPE_PRESETS.map((preset) => {
                    const isActive = normalizeNodeShape(contextNode?.data?.shape) === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={t("mindmap.contextMenu.nodeShapes." + preset.id)}
                        aria-label={t("mindmap.contextMenu.nodeShapes." + preset.id)}
                        aria-pressed={isActive}
                        onClick={() => onApplyNodeShape(preset.id)}
                        className={`tp-cm-icon-btn${isActive ? " is-active" : ""}`}
                      >
                        <span
                          className="block border border-current"
                          style={{
                            borderRadius:
                              preset.id === "rounded"
                                ? "4px"
                                : preset.id === "pill"
                                  ? "999px"
                                  : preset.id === "square"
                                    ? "0px"
                                    : "50%",
                            width: preset.id === "oval" ? "20px" : "28px",
                            height: preset.id === "oval" ? "14px" : "16px",
                          }}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="px-2 py-2">
                {sectionLabel(t("mindmap.contextMenu.nodeColor"))}
                <div className="grid grid-cols-6 gap-2 justify-items-center">
                  {NODE_COLOR_PRESETS.map((preset) => {
                    const isActive =
                      String(contextNode?.style?.background ?? "").toLowerCase() ===
                      preset.style.background.toLowerCase();
                    const label = t("mindmap.nodeColors." + preset.id);
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={label}
                        aria-label={label}
                        aria-pressed={isActive}
                        onClick={() => onApplyNodeColor(preset)}
                        className={`tp-cm-swatch${isActive ? " is-active" : ""}`}
                        style={{ backgroundColor: preset.style.background }}
                      >
                        {isActive && (
                          <Check
                            className="pointer-events-none h-3 w-3"
                            strokeWidth={3}
                            style={{
                              color: getReadableTextColor(preset.style.background),
                              filter: "drop-shadow(0 1px 1px rgba(0,0,0,0.45))",
                            }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3 flex items-center gap-2">
                  <input
                    type="color"
                    value={customNodeColor}
                    onChange={(event) => setCustomNodeColor(event.target.value)}
                    className="h-7 w-10 rounded border border-[var(--tp-b-3)] bg-transparent cursor-pointer"
                    title={t("mindmap.contextMenu.customNodeColor")}
                  />
                  <button
                    type="button"
                    onClick={onApplyCustomNodeColor}
                    className="tp-cm-btn tp-cm-btn--auto"
                  >
                    {t("mindmap.contextMenu.applyCustom")}
                  </button>
                </div>
              </div>
            </>
          )}

          {divider}
          <button
            role="menuitem"
            onClick={onDeleteNode}
            className="w-full text-left px-2.5 h-[28px] text-[13px] text-red-300 hover:bg-[var(--tp-bg-4)] rounded-[var(--tp-radius-control)] flex items-center gap-2"
          >
            {iconGutter(<Trash2 className="w-3.5 h-3.5" />)}
            <span className="truncate">{t("mindmap.contextMenu.deleteNode")}</span>
          </button>
        </>
      )}

      {contextMenu.target.kind === "edge" && (
        <>
          <div className="px-2 py-1.5">
            {sectionLabel(t("mindmap.contextMenu.lineStyle"))}
            <div className="grid grid-cols-4 gap-1">
              {EDGE_PATH_STYLE_PRESETS.map((preset) => {
                const isActive = normalizeEdgePathStyleId(contextEdge?.type) === preset.id;
                const label = t("mindmap.contextMenu.linePaths." + preset.id);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-pressed={isActive}
                    onClick={() => onApplyEdgePathStyle(preset.id)}
                    className={`tp-cm-icon-btn${isActive ? " is-active" : ""}`}
                  >
                    <EdgePathGlyph id={preset.id} color={contextEdgeColor} />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="px-2 py-1.5">
            {sectionLabel(t("mindmap.contextMenu.lineDash"))}
            <div className="grid grid-cols-3 gap-1">
              {EDGE_DASH_PRESETS.map((preset) => {
                const isActive = getEdgeDashStyleId(contextEdge) === preset.id;
                const label = t("mindmap.contextMenu.lineDashes." + preset.id);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-pressed={isActive}
                    onClick={() => onApplyEdgeDashStyle(preset.id)}
                    className={`tp-cm-icon-btn${isActive ? " is-active" : ""}`}
                  >
                    <EdgeDashGlyph id={preset.id} color={contextEdgeColor} />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="px-2 py-1.5">
            {sectionLabel(t("mindmap.contextMenu.lineArrows"))}
            <div className="grid grid-cols-3 gap-1">
              {(["none", "end", "both"] as EdgeArrowMode[]).map((mode) => {
                const isActive = getEdgeArrowMode(contextEdge) === mode;
                const label = t("mindmap.contextMenu.lineArrowModes." + mode);
                return (
                  <button
                    key={mode}
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-pressed={isActive}
                    onClick={() => onApplyEdgeArrows(mode)}
                    className={`tp-cm-icon-btn${isActive ? " is-active" : ""}`}
                  >
                    <EdgeArrowGlyph mode={mode} color={contextEdgeColor} />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="px-2 py-2">
            {sectionLabel(t("mindmap.contextMenu.lineColor"))}
            <div className="grid grid-cols-6 gap-2 justify-items-center">
              {EDGE_COLOR_PRESETS.map((preset) => {
                const isActive = contextEdgeColor === preset.color.toLowerCase();
                const label = t("mindmap.nodeColors." + preset.id);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-pressed={isActive}
                    onClick={() => onApplyEdgeColor(preset.color)}
                    className={`tp-cm-swatch${isActive ? " is-active" : ""}`}
                    style={{ backgroundColor: preset.color }}
                  >
                    {isActive && (
                      <Check
                        className="pointer-events-none h-3 w-3"
                        strokeWidth={3}
                        style={{
                          color: getReadableTextColor(preset.color),
                          filter: "drop-shadow(0 1px 1px rgba(0,0,0,0.45))",
                        }}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {contextEdgeSourceOutgoingCount > 1 && (
              <div className="mt-3">
                {sectionLabel(t("mindmap.contextMenu.applyColorTo"))}
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEdgeColorScope("line")}
                    aria-pressed={edgeColorScope === "line"}
                    className={`tp-cm-btn${edgeColorScope === "line" ? " is-active" : ""}`}
                  >
                    {t("mindmap.contextMenu.thisLine")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEdgeColorScope("fromNode")}
                    aria-pressed={edgeColorScope === "fromNode"}
                    className={`tp-cm-btn${edgeColorScope === "fromNode" ? " is-active" : ""}`}
                  >
                    {t("mindmap.contextMenu.allFromNode")}
                  </button>
                </div>
              </div>
            )}

            <div className="mt-3 flex items-center gap-2">
              <input
                type="color"
                value={customEdgeColor}
                onChange={(event) => setCustomEdgeColor(event.target.value)}
                className="h-7 w-10 rounded border border-[var(--tp-b-3)] bg-transparent cursor-pointer"
                title={t("mindmap.contextMenu.customEdgeColor")}
              />
              <button
                type="button"
                onClick={onApplyCustomEdgeColor}
                className="tp-cm-btn tp-cm-btn--auto"
              >
                {t("mindmap.contextMenu.applyCustom")}
              </button>
            </div>
          </div>

          {divider}
          <button
            type="button"
            role="menuitem"
            onClick={onDeleteEdge}
            className="w-full text-left px-2.5 h-[28px] text-[13px] text-red-300 hover:bg-[var(--tp-bg-4)] rounded-[var(--tp-radius-control)] flex items-center gap-2"
          >
            {iconGutter(<Trash2 className="w-3.5 h-3.5" />)}
            <span className="truncate">{t("mindmap.contextMenu.deleteEdge")}</span>
          </button>
        </>
      )}
    </div>
  );
}
