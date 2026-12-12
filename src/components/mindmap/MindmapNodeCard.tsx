import { Handle, Position, type NodeProps } from "@xyflow/react";

/** Four-sided mindmap node card preserving top/bottom handles for edges. */
export function MindmapNodeCard({ data }: NodeProps) {
  const label = typeof data.label === "string" ? data.label : "";
  return (
    <>
      <Handle type="target" position={Position.Top} id="top" />
      <Handle type="target" position={Position.Left} id="left" />
      <Handle type="source" position={Position.Bottom} id="bottom" />
      <Handle type="source" position={Position.Right} id="right" />
      <div className="pointer-events-none select-none text-center">{label}</div>
    </>
  );
}
