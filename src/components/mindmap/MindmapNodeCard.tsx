import { Handle, Position, type NodeProps } from "@xyflow/react";

/**
 * Eight-sided mindmap node card: the original top/left/bottom/right handles
 * keep their ids for existing saved edges, plus four corner handles for more
 * attachment points. Connections use React Flow's loose connection mode so
 * any handle can be used as a start or end point, and multiple edges between
 * the same pair of nodes can attach at different handles.
 */
export function MindmapNodeCard({ data }: NodeProps) {
  const label = typeof data.label === "string" ? data.label : "";
  return (
    <>
      <Handle type="target" position={Position.Top} id="top" />
      <Handle type="target" position={Position.Left} id="left" />
      <Handle type="source" position={Position.Bottom} id="bottom" />
      <Handle type="source" position={Position.Right} id="right" />
      <Handle
        type="source"
        position={Position.Top}
        id="top-left"
        style={{ left: "0%" }}
      />
      <Handle
        type="source"
        position={Position.Top}
        id="top-right"
        style={{ left: "100%" }}
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom-right"
        style={{ left: "100%" }}
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom-left"
        style={{ left: "0%" }}
      />
      <div className="pointer-events-none select-none text-center">{label}</div>
    </>
  );
}
