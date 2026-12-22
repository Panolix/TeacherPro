import type { EdgeArrowMode, EdgeDashStyleId, EdgePathStyleId } from "./mindmapUtils";

const EDGE_PATH_PREVIEW_PATHS: Record<EdgePathStyleId, string> = {
  smooth: "M4 18 H23 Q27 18 27 14 V8 Q27 4 31 4 H54",
  curved: "M4 18 C23 18 30 4 54 4",
  step: "M4 18 H29 V4 H54",
  straight: "M4 18 L54 4",
};

/** Miniature line previews used by the line context menu. */
export function EdgePathGlyph({ id, color }: { id: EdgePathStyleId; color: string }) {
  return (
    <svg viewBox="0 0 58 22" className="h-[18px] w-full" fill="none" aria-hidden="true">
      <path
        d={EDGE_PATH_PREVIEW_PATHS[id]}
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function EdgeDashGlyph({ id, color }: { id: EdgeDashStyleId; color: string }) {
  return (
    <svg viewBox="0 0 58 22" className="h-[18px] w-full" fill="none" aria-hidden="true">
      <path
        d="M4 17 C22 17 28 5 54 5"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeDasharray={id === "dashed" ? "7 5" : id === "dotted" ? "1.5 4" : undefined}
      />
    </svg>
  );
}

export function EdgeArrowGlyph({ mode, color }: { mode: EdgeArrowMode; color: string }) {
  const hasStart = mode === "both";
  const hasEnd = mode === "end" || mode === "both";
  return (
    <svg viewBox="0 0 58 22" className="h-[18px] w-full" fill="none" aria-hidden="true">
      <line
        x1={hasStart ? 11 : 4}
        y1="11"
        x2={hasEnd ? 47 : 54}
        y2="11"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      {hasEnd && <polygon points="55,11 45,6.5 47.6,11 45,15.5" fill={color} />}
      {hasStart && <polygon points="3,11 13,6.5 10.4,11 13,15.5" fill={color} />}
    </svg>
  );
}
