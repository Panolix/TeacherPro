import { useEffect, type CSSProperties } from "react";
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from "@xyflow/react";

const OVAL_CORNER_INSET = "14.6447%";
const OVAL_CORNER_FAR = "85.3553%";
const ROUNDED_CORNER_RADIUS = 8;

/**
 * Position a corner handle on the visible outline of the node's shape.
 *
 * React Flow places handles on the bounding box, which leaves corner handles
 * floating outside rounded, pill and oval nodes. Each shape therefore gets its
 * own corner geometry:
 * - rounded: on the 8px corner arc at 45 degrees
 * - square: on the exact bounding-box corner
 * - pill: on the semicircular end caps (radius = min(width, height) / 2)
 * - oval: on the ellipse at 45 degrees
 */
function cornerStyle(
  shape: string,
  corner: "top-left" | "top-right" | "bottom-left" | "bottom-right",
  width: number | undefined,
  height: number | undefined,
): CSSProperties {
  const isLeft = corner.endsWith("left");
  const isTop = corner.startsWith("top");

  if (shape === "oval") {
    const left = isLeft ? OVAL_CORNER_INSET : OVAL_CORNER_FAR;
    return isTop ? { left, top: OVAL_CORNER_INSET } : { left, bottom: OVAL_CORNER_INSET };
  }

  let offset = 0;
  if (shape === "pill") {
    const h = typeof height === "number" && height > 0 ? height : 40;
    const w = typeof width === "number" && width > 0 ? width : h;
    const radius = Math.min(w, h) / 2;
    offset = radius * (1 - Math.SQRT1_2);
  } else if (shape === "rounded") {
    offset = ROUNDED_CORNER_RADIUS * (1 - Math.SQRT1_2);
  }

  const inset = Math.round(offset * 100) / 100;
  const horizontal: CSSProperties = isLeft ? { left: inset } : { left: `calc(100% - ${inset}px)` };
  return isTop ? { ...horizontal, top: inset } : { ...horizontal, bottom: inset };
}

/**
 * Eight-sided mindmap node card: the original top/left/bottom/right handles
 * keep their ids and edges keep working; the four corner handles move onto the
 * outline for rounded, pill, square and oval shapes.
 */
export function MindmapNodeCard({ id, data, width, height }: NodeProps) {
  const label = typeof data.label === "string" ? data.label : "";
  const shape = typeof data.shape === "string" ? data.shape : "rounded";
  const updateNodeInternals = useUpdateNodeInternals();

  // React Flow measures handle positions from the DOM. Because corner handles
  // move when the shape or measured size changes, ask it to re-measure so
  // existing edges and new connections attach to the visible outline.
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, shape, width, height, updateNodeInternals]);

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
        style={cornerStyle(shape, "top-left", width, height)}
      />
      <Handle
        type="source"
        position={Position.Top}
        id="top-right"
        style={cornerStyle(shape, "top-right", width, height)}
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom-right"
        style={cornerStyle(shape, "bottom-right", width, height)}
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom-left"
        style={cornerStyle(shape, "bottom-left", width, height)}
      />
      <div className="pointer-events-none select-none text-center">{label}</div>
    </>
  );
}
