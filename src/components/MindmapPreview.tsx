import { useEffect, useState, type CSSProperties } from "react";
import { ReactFlow, Background, Controls, Node, Edge } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { MindmapData } from "../store";
import { useTranslation } from "../i18n/useTranslation";

// Read-only mindmap preview component. Kept in its own module so read-only
// previews do not pull @xyflow/react into the initial entry bundle.
export function MindmapPreview({
  nodes,
  edges,
}: {
  nodes: MindmapData["nodes"];
  edges: MindmapData["edges"];
}) {
  const { t } = useTranslation();
  const [rfNodes, setRfNodes] = useState<Node[]>([]);
  const [rfEdges, setRfEdges] = useState<Edge[]>([]);

  useEffect(() => {
    // Convert mindmap data to ReactFlow format
    const convertedNodes: Node[] = (nodes || []).map((n) => {
      const dataObj = (n.data && typeof n.data === "object" ? n.data : {}) as {
        label?: unknown;
        style?: CSSProperties & { backgroundColor?: string };
      };
      const savedStyle: CSSProperties & { backgroundColor?: string } =
        n.style && typeof n.style === "object"
          ? n.style
          : dataObj.style && typeof dataObj.style === "object"
            ? dataObj.style
            : {};
      return {
        id: n.id || String(Math.random()),
        position: { x: n.position?.x || 0, y: n.position?.y || 0 },
        data: {
          label: typeof dataObj.label === "string" && dataObj.label ? dataObj.label : t("mindmap.newIdea"),
          style: savedStyle,
        },
        style: {
          background:
            savedStyle.background || savedStyle.backgroundColor || "#2d2d2d",
          color: savedStyle.color || "#e5e7eb",
          border: "1px solid #404040",
          borderRadius: "8px",
          padding: "10px 14px",
          fontSize: "14px",
          fontWeight: 500,
          minWidth: 120,
          ...savedStyle,
        },
      };
    });

    const convertedEdges: Edge[] = (edges || []).map((e) => ({
      id: e.id || `${e.source ?? ""}-${e.target ?? ""}`,
      source: e.source ?? "",
      target: e.target ?? "",
      style: { stroke: "#60a5fa", strokeWidth: 2 },
      type: "smoothstep",
    }));

    setRfNodes(convertedNodes);
    setRfEdges(convertedEdges);
  }, [nodes, edges, t]);

  if (rfNodes.length === 0) {
    return (
      <div className="h-full flex items-center justify-center text-gray-400">
        {t("vaultPreview.noNodes")}
      </div>
    );
  }

  return (
    <div className="h-full w-full" style={{ minHeight: "400px" }}>
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        zoomOnScroll={true}
        panOnScroll={true}
        proOptions={{ hideAttribution: true }}
      >
        <Background color="#404040" gap={16} size={1} />
        <Controls className="!bg-[#1e1e1e] !border-[#333]" />
      </ReactFlow>
    </div>
  );
}
