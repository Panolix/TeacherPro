import type { RefObject } from "react";
import type { Edge, Node } from "@xyflow/react";
import {
  Check,
  ClipboardPaste,
  Copy as CopyIcon,
  ExternalLink,
  FolderOpen,
  Scissors,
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

  return (
    <div
      ref={contextMenuRef}
      className={buildContextMenuClassName("z-50 min-w-[180px]")}
      style={{
        top: contextMenu.y,
        left: contextMenu.x,
        ...(contextMenu.target.kind === "pane" ? {} : { width: 272 }),
      }}
      onClick={(event) => event.stopPropagation()}
    >
      {contextMenu.target.kind !== "edge" && (
        <button
          onClick={onAdd}
          className="w-full text-left px-3 py-2 text-[14px] text-gray-200 hover:bg-[var(--tp-bg-4)] rounded"
        >
          {contextMenu.target.kind === "pane"
            ? t("mindmap.contextMenu.addNodeHere")
            : t("mindmap.contextMenu.addLinkedNode")}
        </button>
      )}

      {contextMenu.target.kind === "node" && (
        <>
          <button
            onClick={onCopy}
            className="w-full text-left px-3 py-2 text-[14px] text-gray-200 hover:bg-[var(--tp-bg-4)] rounded flex items-center gap-2"
          >
            <CopyIcon className="w-3.5 h-3.5" /> {t("mindmap.contextMenu.copy")}
          </button>
          <button
            onClick={onCut}
            className="w-full text-left px-3 py-2 text-[14px] text-gray-200 hover:bg-[var(--tp-bg-4)] rounded flex items-center gap-2"
          >
            <Scissors className="w-3.5 h-3.5" /> {t("mindmap.contextMenu.cut")}
          </button>
        </>
      )}

      {contextMenu.target.kind !== "edge" && hasClipboard && (
        <button
          onClick={onPaste}
          className="w-full text-left px-3 py-2 text-[14px] text-gray-200 hover:bg-[var(--tp-bg-4)] rounded flex items-center gap-2"
        >
          <ClipboardPaste className="w-3.5 h-3.5" /> {t("mindmap.contextMenu.paste")}
        </button>
      )}

      {contextMenu.target.kind === "pane" && (
        <button
          onClick={onSelectAll}
          className="w-full text-left px-3 py-2 text-[14px] text-gray-200 hover:bg-[var(--tp-bg-4)] rounded"
        >
          {t("mindmap.contextMenu.selectAll")}
        </button>
      )}

      {contextMenu.target.kind === "node" && (
        <>
          {contextMaterialMeta ? (
            <>
              <button
                onClick={onPreviewMaterial}
                className="w-full text-left px-3 py-2 text-[14px] text-gray-200 hover:bg-[var(--tp-bg-4)] rounded"
              >
                {t("mindmap.contextMenu.previewMaterial")}
              </button>
              <button
                onClick={onOpenMaterial}
                className="w-full text-left px-3 py-2 text-[14px] text-gray-200 hover:bg-[var(--tp-bg-4)] rounded flex items-center gap-2"
              >
                <ExternalLink className="w-3.5 h-3.5" /> {t("mindmap.contextMenu.open")}
              </button>
              <button
                onClick={onRevealMaterial}
                className="w-full text-left px-3 py-2 text-[14px] text-gray-200 hover:bg-[var(--tp-bg-4)] rounded flex items-center gap-2"
              >
                <FolderOpen className="w-3.5 h-3.5" />{" "}
                {t("mindmap.contextMenu.revealInFileManager")}
              </button>
            </>
          ) : (
            <>
              <button
                onClick={onRename}
                className="w-full text-left px-3 py-2 text-[14px] text-gray-200 hover:bg-[var(--tp-bg-4)] rounded"
              >
                {t("mindmap.contextMenu.renameNode")}
              </button>

              <div className="px-2 py-1.5">
                <div className="text-[13px] uppercase tracking-wider text-gray-500 mb-2">
                  {t("mindmap.contextMenu.nodeShape")}
                </div>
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
                <div className="text-[13px] uppercase tracking-wider text-gray-500 mb-2">
                  {t("mindmap.contextMenu.nodeColor")}
                </div>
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
                    className="h-7 w-10 rounded border border-[#444] bg-transparent cursor-pointer"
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

          <button
            onClick={onDeleteNode}
            className="w-full text-left px-3 py-2 text-[14px] text-red-300 hover:bg-[var(--tp-bg-4)] rounded"
          >
            {t("mindmap.contextMenu.deleteNode")}
          </button>
        </>
      )}

      {contextMenu.target.kind === "edge" && (
        <>
          <div className="px-2 py-1.5">
            <div className="text-[13px] uppercase tracking-wider text-gray-500 mb-1.5">
              {t("mindmap.contextMenu.lineStyle")}
            </div>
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
            <div className="text-[13px] uppercase tracking-wider text-gray-500 mb-1.5">
              {t("mindmap.contextMenu.lineDash")}
            </div>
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
            <div className="text-[13px] uppercase tracking-wider text-gray-500 mb-1.5">
              {t("mindmap.contextMenu.lineArrows")}
            </div>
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
            <div className="text-[13px] uppercase tracking-wider text-gray-500 mb-2">
              {t("mindmap.contextMenu.lineColor")}
            </div>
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
                <div className="text-[13px] uppercase tracking-wider text-gray-500 mb-1.5">
                  {t("mindmap.contextMenu.applyColorTo")}
                </div>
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
                className="h-7 w-10 rounded border border-[#444] bg-transparent cursor-pointer"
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

          <button
            type="button"
            onClick={onDeleteEdge}
            className="w-full text-left px-3 py-2 text-[14px] text-red-300 hover:bg-[var(--tp-bg-4)] rounded"
          >
            {t("mindmap.contextMenu.deleteEdge")}
          </button>
        </>
      )}
    </div>
  );
}
