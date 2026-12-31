import type { Editor as TipTapEditor } from "@tiptap/react";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  ChevronDown,
  Eraser,
  ExternalLink,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus as MinusIcon,
  Quote,
  Redo,
  Strikethrough,
  Subscript as SubscriptIcon,
  Superscript as SuperscriptIcon,
  Table as TableIcon,
  Underline,
  Undo,
  X,
} from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useTranslation } from "../../i18n/useTranslation";
import { normalizeColorForPicker } from "../../utils/colors";
import { MOD_LABEL, REDO_LABEL, UNDO_LABEL } from "./editorKeys";

const COLOR_PRESETS = [
  "#111111", "#475569", "#94a3b8", "#ffffff", "#dc2626",
  "#ea580c", "#f59e0b", "#fef08a", "#16a34a", "#0d9488",
  "#2563eb", "#4f46e5", "#9333ea", "#db2777", "#64748b",
];

// 5 columns of 18px swatches + 6px gaps + 6px padding + 1px border.
const COLOR_PALETTE_WIDTH = 128;
const COLOR_PALETTE_HEIGHT = 108;
const COLOR_PALETTE_GAP = 8;

export const MenuBar = ({
  editor,
  onInsertCustomTable,
  lastHighlightColor,
  lastTextColor,
  lastUnderlineColor,
  onHighlightColorChange,
  onTextColorChange,
  onUnderlineColorChange,
}: {
  editor: TipTapEditor | null;
  onInsertCustomTable: () => void;
  lastHighlightColor: string;
  lastTextColor: string | null;
  lastUnderlineColor: string | null;
  onHighlightColorChange: (color: string) => void;
  onTextColorChange: (color: string) => void;
  onUnderlineColorChange: (color: string) => void;
}) => {
  const { t } = useTranslation();
  // Force a re-render when the editor state changes so active buttons update
  const [, setForceUpdate] = useState(0);
  const [fontSizeOpen, setFontSizeOpen] = useState(false);
  const fontSizeWrapRef = useRef<HTMLDivElement>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const linkWrapRef = useRef<HTMLDivElement>(null);
  const [fontFamilyOpen, setFontFamilyOpen] = useState(false);
  const [palette, setPalette] = useState<{ kind: "text" | "underline" | "highlight"; top: number; left: number } | null>(null);
  const fontFamilyWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!editor) return;

    const handleUpdate = () => {
      setForceUpdate((prev) => prev + 1);
    };

    editor.on("transaction", handleUpdate);
    editor.on("selectionUpdate", handleUpdate);

    return () => {
      editor.off("transaction", handleUpdate);
      editor.off("selectionUpdate", handleUpdate);
    };
  }, [editor]);

  // Close font-size dropdown on outside click / Escape
  useEffect(() => {
    if (!fontSizeOpen) return;
    const onDown = (e: MouseEvent) => {
      if (fontSizeWrapRef.current && !fontSizeWrapRef.current.contains(e.target as Node)) {
        setFontSizeOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFontSizeOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [fontSizeOpen]);

  // Close link popover on outside click / Escape
  useEffect(() => {
    if (!linkOpen) return;
    const onDown = (e: MouseEvent) => {
      if (linkWrapRef.current && !linkWrapRef.current.contains(e.target as Node)) {
        setLinkOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLinkOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [linkOpen]);

  // Close font-family popover on outside click / Escape
  useEffect(() => {
    if (!fontFamilyOpen) return;
    const onDown = (e: MouseEvent) => {
      if (fontFamilyWrapRef.current && !fontFamilyWrapRef.current.contains(e.target as Node)) {
        setFontFamilyOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFontFamilyOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [fontFamilyOpen]);

  // Close the colour palette on outside click / Escape.
  useEffect(() => {
    if (!palette) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      const el = document.getElementById("tp-rail-color-palette");
      if (el && el.contains(target as Node)) return;
      // Let the split button's own click/contextmenu handler toggle closed instead of close-then-reopen.
      if (target?.closest?.(`[data-color-split="${palette.kind}"]`)) return;
      setPalette(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPalette(null);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [palette]);

  const openLinkPopover = useCallback(() => {
    if (!editor) {
      return;
    }
    setLinkUrl(editor.getAttributes("link").href || "");
    setLinkOpen(true);
  }, [editor]);

  // Mod+K (dispatched from the link extension shortcut) opens the popover.
  useEffect(() => {
    const handleOpen = () => openLinkPopover();
    window.addEventListener("tp:open-link-popover", handleOpen);
    return () => window.removeEventListener("tp:open-link-popover", handleOpen);
  }, [openLinkPopover]);

  if (!editor) {
    return null;
  }

  const applyLink = () => {
    const raw = linkUrl.trim();
    if (!raw) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      setLinkOpen(false);
      return;
    }

    const href = /^(https?:|mailto:|tel:)/i.test(raw) ? raw : `https://${raw}`;
    const { empty } = editor.state.selection;

    if (empty) {
      editor
        .chain()
        .focus()
        .insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] })
        .run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }

    setLinkOpen(false);
  };

  const removeLink = () => {
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    setLinkOpen(false);
  };

  const FONT_SIZES = ["8pt", "10pt", "11pt", "12pt", "14pt", "16pt", "18pt", "24pt"];
  const currentFontSize = editor.getAttributes("textStyle").fontSize || "11pt";
  const FONT_FAMILIES: { label: string; value: string | null; group?: string }[] = [
    { label: t("editor.toolbar.fontFamilyDefault"), value: null },
    { label: "Inter", value: "'Inter', 'Segoe UI', sans-serif", group: t("editor.toolbar.fontGroupSans") },
    { label: "Lato", value: "'Lato', 'Segoe UI', sans-serif", group: t("editor.toolbar.fontGroupSans") },
    { label: "Nunito", value: "'Nunito', 'Segoe UI', sans-serif", group: t("editor.toolbar.fontGroupSans") },
    { label: "Lexend", value: "'Lexend', 'Segoe UI', sans-serif", group: t("editor.toolbar.fontGroupSans") },
    { label: "Atkinson Hyperlegible", value: "'Atkinson Hyperlegible', 'Segoe UI', sans-serif", group: t("editor.toolbar.fontGroupSans") },
    { label: "Merriweather", value: "'Merriweather', Georgia, serif", group: t("editor.toolbar.fontGroupSerif") },
    { label: "Lora", value: "'Lora', Georgia, serif", group: t("editor.toolbar.fontGroupSerif") },
    { label: "Playfair Display", value: "'Playfair Display', Georgia, serif", group: t("editor.toolbar.fontGroupSerif") },
    { label: "EB Garamond", value: "'EB Garamond', Georgia, serif", group: t("editor.toolbar.fontGroupSerif") },
    { label: "Caveat", value: "'Caveat', 'Comic Sans MS', cursive", group: t("editor.toolbar.fontGroupHandwriting") },
    { label: "Patrick Hand", value: "'Patrick Hand', 'Comic Sans MS', cursive", group: t("editor.toolbar.fontGroupHandwriting") },
    { label: "Shadows Into Light", value: "'Shadows Into Light', 'Comic Sans MS', cursive", group: t("editor.toolbar.fontGroupHandwriting") },
    { label: "Arial", value: "Arial, Helvetica, sans-serif", group: t("editor.toolbar.fontGroupSystem") },
    { label: "Calibri", value: "Calibri, Candara, 'Segoe UI', sans-serif", group: t("editor.toolbar.fontGroupSystem") },
    { label: "Georgia", value: "Georgia, 'Times New Roman', serif", group: t("editor.toolbar.fontGroupSystem") },
    { label: "Times New Roman", value: "'Times New Roman', Times, serif", group: t("editor.toolbar.fontGroupSystem") },
    { label: "Courier New", value: "'Courier New', Courier, monospace", group: t("editor.toolbar.fontGroupSystem") },
    { label: "Verdana", value: "Verdana, Geneva, sans-serif", group: t("editor.toolbar.fontGroupSystem") },
    { label: "Trebuchet MS", value: "'Trebuchet MS', Tahoma, Geneva, sans-serif", group: t("editor.toolbar.fontGroupSystem") },
  ];
  const currentFontFamily = editor.getAttributes("textStyle").fontFamily || "";
  const isLightTheme =
    typeof document !== "undefined" &&
    document.documentElement.getAttribute("data-tp-lesson-paper") === "light";
  const defaultTextColor = isLightTheme ? "#111111" : "#f8f8f8";
  const currentTextColor = normalizeColorForPicker(
    editor.getAttributes("textStyle").color,
    lastTextColor ?? defaultTextColor,
  );
  const currentUnderlineColor = normalizeColorForPicker(
    editor.getAttributes("textStyle").underlineColor,
    lastUnderlineColor ?? defaultTextColor,
  );
  const currentHighlightColor = normalizeColorForPicker(
    editor.getAttributes("highlight").color,
    lastHighlightColor,
  );
  // The palette marks the swatch that matches the colour actually applied to
  // the selection. With no explicit colour, no swatch is checked; the rail
  // chip still shows the last-used colour.
  const paletteExplicitColor =
    palette?.kind === "text"
      ? editor.getAttributes("textStyle").color
      : palette?.kind === "underline"
        ? editor.getAttributes("textStyle").underlineColor
        : palette?.kind === "highlight"
          ? editor.getAttributes("highlight").color
          : null;
  const paletteActiveColor = paletteExplicitColor
    ? normalizeColorForPicker(
        paletteExplicitColor,
        palette?.kind === "underline"
          ? currentUnderlineColor
          : palette?.kind === "highlight"
            ? currentHighlightColor
            : currentTextColor,
      )
    : null;
  // Each color tool shows active only when the attribute is actually applied to the selection;
  // opening the chevron palette highlights only the chevron half, not the whole button.
  const textColorToolActive = Boolean(editor.getAttributes("textStyle").color);
  const underlineColorToolActive = Boolean(
    editor.getAttributes("textStyle").underlineColor,
  );
  const highlightToolActive = editor.isActive("highlight");

  // Clicking a color button toggles that colour attribute on the selection;
  // right-click opens the picker. The chip fill keeps the last-used colour.
  const appliedTextColor = lastTextColor ?? defaultTextColor;
  const appliedUnderlineColor = lastUnderlineColor ?? defaultTextColor;

  // All typography settings live on the shared 	extStyle mark. A bare
  // setMark call replaces the mark and wipes its other attributes, so every
  // change here merges with the current attributes instead.
  const applyTextStyleAttrs = (attrs: Record<string, unknown>) => {
    const current = editor.getAttributes("textStyle");
    editor.chain().focus().setMark("textStyle", { ...current, ...attrs }).run();
  };
  const clearTextStyleAttr = (attr: string) => {
    const current = editor.getAttributes("textStyle");
    editor.chain().focus().setMark("textStyle", { ...current, [attr]: null }).removeEmptyTextStyle().run();
  };

  const applyUnderlineColor = (color: string) => {
    // Store the colour on the textStyle mark only. Underline is a separate
    // formatting toggle and must not be enabled as a side effect.
    applyTextStyleAttrs({ underlineColor: color });
  };

  const toggleTextColor = () => {
    if (editor.getAttributes("textStyle").color) {
      clearTextStyleAttr("color");
    } else {
      onTextColorChange(appliedTextColor);
      applyTextStyleAttrs({ color: appliedTextColor });
    }
  };

  const toggleUnderlineColor = () => {
    if (editor.getAttributes("textStyle").underlineColor) {
      clearTextStyleAttr("underlineColor");
    } else {
      onUnderlineColorChange(appliedUnderlineColor);
      applyUnderlineColor(appliedUnderlineColor);
    }
  };

  const readableInk = (hex: string) => {
    const match = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!match) return "#f8f8f8";
    const value = parseInt(match[1], 16);
    const r = (value >> 16) & 255;
    const g = (value >> 8) & 255;
    const b = value & 255;
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.6 ? "#111111" : "#f5f5f5";
  };

  const openPalette = (
    kind: "text" | "underline" | "highlight",
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "click" && palette?.kind === kind) {
      setPalette(null);
      return;
    }
    // Anchor to the outer split-button container so the popover clears both halves of the chip.
    const anchor = event.currentTarget.closest("[data-color-split]") ?? event.currentTarget;
    const rect = anchor.getBoundingClientRect();
    setPalette({
      kind,
      top: Math.min(
        Math.max(8, rect.top - 8),
        window.innerHeight - COLOR_PALETTE_HEIGHT - 8,
      ),
      left: Math.max(8, rect.left - COLOR_PALETTE_WIDTH - COLOR_PALETTE_GAP),
    });
  };

  const applyPaletteColor = (color: string) => {
    if (!palette) return;
    if (palette.kind === "text") {
      onTextColorChange(color);
      applyTextStyleAttrs({ color });
    } else if (palette.kind === "underline") {
      onUnderlineColorChange(color);
      applyUnderlineColor(color);
    } else {
      onHighlightColorChange(color);
      editor.chain().focus().setHighlight({ color }).run();
    }
    setPalette(null);
  };

  // --- Vertical Right Rail (v5 unified 28px grid, 64px boxes inside 90px rail) ---
  const railBtn = (isActive?: boolean) =>
    `h-[28px] w-[28px] inline-flex items-center justify-center rounded-[var(--tp-radius-control)] ${
      isActive ? "tp-rail-btn-active" : "tp-rail-btn"
    }`;
  const compactBtn = (isActive?: boolean) =>
    `h-[28px] w-[28px] inline-flex items-center justify-center rounded-[var(--tp-radius-control)] ${
      isActive ? "tp-rail-btn-active" : "tp-rail-btn"
    }`;
  const railGroup = (children: React.ReactNode, cols: 1 | 2 = 2) => (
    <div
      className={`${
        cols === 2 ? "w-[64px] grid grid-cols-2 gap-[2px] justify-items-center" : "w-[34px] flex flex-col items-center gap-[2px]"
      } rounded-[var(--tp-radius-control)] border border-[var(--tp-b-1)] bg-[var(--tp-bg-2)] p-[2px]`}
    >
      {children}
    </div>
  );
  const railLabel = (label: string) => (
    <div className="tp-rail-label">{label}</div>
  );

  return (
    <div
      className="tp-editor-rail print:hidden self-stretch flex flex-col items-center py-2 px-1 gap-1.5 overflow-y-auto shrink-0"
      role="toolbar"
      aria-orientation="vertical"
      aria-label={t("editor.toolbar.railLabel")}
      style={{
        width: "var(--tp-rail-w)",
        background: "var(--tp-bg-1)",
        borderLeft: "1px solid var(--tp-b-1)",
      }}
    >
      {railLabel(t("editor.toolbar.groups.text"))}

      {/* Font size — custom popover dropdown (zero chevron overlap) */}
      <div ref={fontSizeWrapRef} className="relative">
        <button
          type="button"
          onClick={() => setFontSizeOpen((v) => !v)}
          className="h-[28px] w-[64px] px-2 inline-flex items-center justify-between rounded-[var(--tp-radius-control)] text-[13px] font-medium cursor-pointer outline-none bg-[var(--tp-bg-2)] border border-[var(--tp-b-2)] text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)]"
          title={t("editor.toolbar.fontSize")}
          aria-haspopup="listbox"
          aria-expanded={fontSizeOpen}
        >
          <span className="leading-none tabular-nums">
            {currentFontSize.replace("pt", "")}
          </span>
          <ChevronDown className="h-3 w-3 shrink-0 opacity-65" />
        </button>
        {fontSizeOpen && (() => {
          const rect = fontSizeWrapRef.current?.getBoundingClientRect();
          const top = rect ? rect.top : 0;
          const left = rect ? rect.left - 92 : 0; // 84px width + 8px gap
          return (
            <div
              className="py-1 rounded-[var(--tp-radius-card)] shadow-2xl"
              style={{
                position: "fixed",
                top,
                left,
                zIndex: "var(--tp-z-dialog)",
                background: "var(--tp-bg-2)",
                border: "1px solid var(--tp-b-2)",
                minWidth: "84px",
              }}
              role="listbox"
            >
              {FONT_SIZES.map((size) => {
                const isSelected = size === currentFontSize;
                return (
                  <button
                    key={size}
                    onClick={() => {
                      applyTextStyleAttrs({ fontSize: size });
                      setFontSizeOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-1 text-[13px] text-left ${
                      isSelected
                        ? "bg-[var(--tp-accent-tint)] text-[var(--tp-accent)]"
                        : "text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
                    }`}
                    role="option"
                    aria-selected={isSelected}
                  >
                    <span>{size.replace("pt", "")} pt</span>
                    {isSelected && <span className="text-[13px]">●</span>}
                  </button>
                );
              })}
            </div>
          );
        })()}
      </div>
      {/* Font family — custom popover dropdown (zero chevron overlap) */}
      <div ref={fontFamilyWrapRef} className="relative">
        <button
          type="button"
          onClick={() => setFontFamilyOpen((v) => !v)}
          className="h-[28px] w-[64px] px-2 inline-flex items-center justify-between rounded-[var(--tp-radius-control)] text-[13px] font-medium cursor-pointer outline-none bg-[var(--tp-bg-2)] border border-[var(--tp-b-2)] text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)]"
          title={t("editor.toolbar.fontFamily")}
          aria-haspopup="listbox"
          aria-expanded={fontFamilyOpen}
        >
          <span className="leading-none">Aa</span>
          <ChevronDown className="h-3 w-3 shrink-0 opacity-65" />
        </button>
        {fontFamilyOpen && (() => {
          const rect = fontFamilyWrapRef.current?.getBoundingClientRect();
          const top = rect ? rect.top : 0;
          const left = rect ? rect.left - 180 : 0; // 172px width + 8px gap
          return (
            <div
              className="py-1 rounded-[var(--tp-radius-card)] shadow-2xl"
              style={{
                position: "fixed",
                top,
                left,
                zIndex: "var(--tp-z-dialog)",
                background: "var(--tp-bg-2)",
                border: "1px solid var(--tp-b-2)",
                minWidth: "172px",
                maxHeight: "60vh",
                overflowY: "auto",
              }}
              role="listbox"
            >
              {FONT_FAMILIES.map((option, index) => {
                const isSelected = (option.value || "") === currentFontFamily;
                const showGroup =
                  option.group && option.group !== FONT_FAMILIES[index - 1]?.group;
                return (
                  <Fragment key={option.label}>
                    {showGroup && (
                      <div className="px-3 pt-1.5 pb-0.5 text-[13px] font-normal uppercase tracking-[0.02em] text-[var(--tp-t-3)]">
                        {option.group}
                      </div>
                    )}
                    <button
                      onClick={() => {
                        if (option.value) {
                          applyTextStyleAttrs({ fontFamily: option.value });
                        } else {
                          clearTextStyleAttr("fontFamily");
                        }
                        setFontFamilyOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-1 text-[13px] text-left ${
                        isSelected
                          ? "bg-[var(--tp-accent-tint)] text-[var(--tp-accent)]"
                          : "text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
                      }`}
                      style={{ fontFamily: option.value ?? undefined }}
                      role="option"
                      aria-selected={isSelected}
                    >
                      <span>{option.label}</span>
                      {isSelected && <span className="text-[13px]">●</span>}
                    </button>
                  </Fragment>
                );
              })}
            </div>
          );
        })()}
      </div>

      {/* Bold / Italic / Underline / Strike — compact 2x2 outlined box */}
      {railGroup(
        <>
          <button
            onClick={() => editor.chain().focus().toggleBold().run()}
            disabled={!editor.can().chain().focus().toggleBold().run()}
            className={railBtn(editor.isActive("bold"))}
            title={`${t("editor.toolbar.bold")} (${MOD_LABEL}+B)`}
          >
            <Bold className="w-4 h-4" />
          </button>
          <button
            onClick={() => editor.chain().focus().toggleItalic().run()}
            disabled={!editor.can().chain().focus().toggleItalic().run()}
            className={railBtn(editor.isActive("italic"))}
            title={`${t("editor.toolbar.italic")} (${MOD_LABEL}+I)`}
          >
            <Italic className="w-4 h-4" />
          </button>
          <button
            onClick={() => editor.chain().focus().toggleUnderline().run()}
            disabled={!editor.can().chain().focus().toggleUnderline().run()}
            className={railBtn(editor.isActive("underline"))}
            title={`${t("editor.toolbar.underline")} (${MOD_LABEL}+U)`}
          >
            <Underline className="w-4 h-4" />
          </button>
          <button
            onClick={() => editor.chain().focus().toggleStrike().run()}
            disabled={!editor.can().chain().focus().toggleStrike().run()}
            className={railBtn(editor.isActive("strike"))}
            title={`${t("editor.toolbar.strikethrough")} (${MOD_LABEL}+Shift+S)`}
          >
            <Strikethrough className="w-4 h-4" />
          </button>
        </>,
        2,
      )}

      {railLabel(t("editor.toolbar.groups.color"))}

      {/* Colors A / U / H — uniform w-[64px] true split buttons (left toggles, chevron opens palette) */}
      <div className="flex flex-col gap-1">
        {(
          [
            {
              kind: "text" as const,
              label: "A",
              color: currentTextColor,
              active: textColorToolActive,
              title: t("editor.toolbar.textColorToggle"),
              onToggle: toggleTextColor,
            },
            {
              kind: "underline" as const,
              label: "U",
              color: currentUnderlineColor,
              active: underlineColorToolActive,
              title: t("editor.toolbar.underlineColorToggle"),
              onToggle: toggleUnderlineColor,
            },
            {
              kind: "highlight" as const,
              label: "H",
              color: currentHighlightColor,
              active: highlightToolActive,
              title: t("editor.toolbar.highlightToggle"),
              onToggle: () => {
                if (editor.isActive("highlight")) {
                  editor.chain().focus().unsetHighlight().run();
                } else {
                  editor.chain().focus().setHighlight({ color: lastHighlightColor }).run();
                }
              },
            },
          ] as const
        ).map((chip) => {
          const ink = readableInk(chip.color);
          const isPaletteOpen = palette?.kind === chip.kind;
          return (
            <div
              key={chip.kind}
              data-color-split={chip.kind}
              className={`tp-rail-color-split inline-flex h-[28px] w-[64px] overflow-hidden rounded-[var(--tp-radius-control)] border ${
                chip.active
                  ? "border-[var(--tp-accent)] ring-1 ring-[var(--tp-accent)]"
                  : "border-[var(--tp-b-3)]"
              }`}
              style={{ background: chip.color, color: ink }}
            >
              <button
                type="button"
                onClick={chip.onToggle}
                onContextMenu={(event) => openPalette(chip.kind, event)}
                aria-pressed={chip.active}
                title={chip.title}
                className="inline-flex flex-1 items-center justify-center text-[13px] font-semibold hover:brightness-110"
                style={{ color: ink }}
              >
                {chip.label}
              </button>
              <button
                type="button"
                onClick={(event) => openPalette(chip.kind, event)}
                aria-expanded={isPaletteOpen}
                aria-label={`${chip.title} — ${t("editor.toolbar.pickColor")}`}
                title={t("editor.toolbar.pickColor")}
                className={`inline-flex w-[18px] shrink-0 items-center justify-center border-l border-black/25 ${
                  isPaletteOpen ? "bg-black/35" : "bg-black/15 hover:bg-black/25"
                }`}
                style={{ color: ink }}
              >
                <ChevronDown className="h-2.5 w-2.5 opacity-90" />
              </button>
            </div>
          );
        })}
      </div>

      {palette && (
        <div
          id="tp-rail-color-palette"
          className="fixed z-[var(--tp-z-dialog)] p-1.5 rounded-[var(--tp-radius-card)] shadow-[0_8px_24px_rgba(0,0,0,0.38)]"
          style={{
            top: palette.top,
            left: palette.left,
            background: "var(--tp-bg-2)",
            border: "1px solid var(--tp-b-2)",
            width: `${COLOR_PALETTE_WIDTH}px`,
          }}
        >
          <div className="grid grid-cols-5 gap-1.5">
            {COLOR_PRESETS.map((color) => {
              const isActive = color.toLowerCase() === paletteActiveColor?.toLowerCase();
              return (
                <button
                  key={color}
                  type="button"
                  title={color}
                  aria-pressed={isActive}
                  onClick={() => applyPaletteColor(color)}
                  className={`inline-flex h-[18px] w-[18px] items-center justify-center rounded border transition-transform hover:scale-110 ${
                    isActive
                      ? "border-white ring-2 ring-white ring-offset-1 ring-offset-[var(--tp-bg-2)]"
                      : "border-[var(--tp-b-3)]"
                  }`}
                  style={{ background: color }}
                >
                  {isActive && (
                    <Check
                      className="pointer-events-none h-3 w-3"
                      strokeWidth={3}
                      style={{
                        color: readableInk(color),
                        filter: "drop-shadow(0 1px 1px rgba(0,0,0,0.45))",
                      }}
                    />
                  )}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => {
              if (palette.kind === "text") {
                clearTextStyleAttr("color");
              } else if (palette.kind === "underline") {
                clearTextStyleAttr("underlineColor");
              } else {
                editor.chain().focus().unsetHighlight().run();
              }
              setPalette(null);
            }}
            className="mt-1 w-full rounded-[var(--tp-radius-control)] px-2 py-1 text-left text-[13px] font-medium text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
          >
            {t("editor.toolbar.reset")}
          </button>
        </div>
      )}

      {railLabel(t("editor.toolbar.groups.blocks"))}

      {/* Headings */}
      {railGroup(
        <>
          <button
            onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
            className={railBtn(editor.isActive("heading", { level: 1 }))}
            title={t("editor.toolbar.heading1")}
          >
            <Heading1 className="w-4 h-4" />
          </button>
          <button
            onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
            className={railBtn(editor.isActive("heading", { level: 2 }))}
            title={t("editor.toolbar.heading2")}
          >
            <Heading2 className="w-4 h-4" />
          </button>
          <button
            onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
            className={railBtn(editor.isActive("heading", { level: 3 }))}
            title={t("editor.toolbar.heading3")}
          >
            <Heading3 className="w-4 h-4" />
          </button>
          <button
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
            className={railBtn(editor.isActive("blockquote"))}
            title={`${t("editor.toolbar.blockquote")} (${MOD_LABEL}+Shift+B)`}
          >
            <Quote className="w-4 h-4" />
          </button>
        </>,
        2,
      )}

      {/* Lists + Horizontal rule */}
      {railGroup(
        <>
          <button
            onClick={() => editor.chain().focus().toggleBulletList().run()}
            className={railBtn(editor.isActive("bulletList"))}
            title={`${t("editor.toolbar.bulletList")} (${MOD_LABEL}+Shift+8)`}
          >
            <List className="w-4 h-4" />
          </button>
          <button
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
            className={railBtn(editor.isActive("orderedList"))}
            title={`${t("editor.toolbar.orderedList")} (${MOD_LABEL}+Shift+7)`}
          >
            <ListOrdered className="w-4 h-4" />
          </button>
          <button
            onClick={() => editor.chain().focus().toggleTaskList().run()}
            className={railBtn(editor.isActive("taskList"))}
            title={`${t("editor.toolbar.taskList")} (${MOD_LABEL}+Shift+9)`}
          >
            <ListChecks className="w-4 h-4" />
          </button>
          <button
            onClick={() => editor.chain().focus().setHorizontalRule().run()}
            className={railBtn(false)}
            title={t("editor.toolbar.horizontalRule")}
          >
            <MinusIcon className="w-4 h-4" />
          </button>
        </>,
        2,
      )}

      {/* Text alignment */}
      {railGroup(
        <>
          <button
            onClick={() => editor.chain().focus().setTextAlign("left").run()}
            className={compactBtn(editor.isActive({ textAlign: "left" }))}
            title={`${t("editor.toolbar.alignLeft")} (${MOD_LABEL}+L)`}
          >
            <AlignLeft className="w-4 h-4" />
          </button>
          <button
            onClick={() => editor.chain().focus().setTextAlign("center").run()}
            className={compactBtn(editor.isActive({ textAlign: "center" }))}
            title={`${t("editor.toolbar.alignCenter")} (${MOD_LABEL}+E)`}
          >
            <AlignCenter className="w-4 h-4" />
          </button>
          <button
            onClick={() => editor.chain().focus().setTextAlign("right").run()}
            className={compactBtn(editor.isActive({ textAlign: "right" }))}
            title={`${t("editor.toolbar.alignRight")} (${MOD_LABEL}+R)`}
          >
            <AlignRight className="w-4 h-4" />
          </button>
          <button
            onClick={() => editor.chain().focus().setTextAlign("justify").run()}
            className={compactBtn(editor.isActive({ textAlign: "justify" }))}
            title={`${t("editor.toolbar.alignJustify")} (${MOD_LABEL}+J)`}
          >
            <AlignJustify className="w-4 h-4" />
          </button>
        </>,
        2,
      )}

      {/* Subscript / Superscript */}
      {railGroup(
        <>
          <button
            onClick={() => editor.chain().focus().toggleSubscript().run()}
            className={compactBtn(editor.isActive("subscript"))}
            title={t("editor.toolbar.subscript")}
          >
            <SubscriptIcon className="w-4 h-4" />
          </button>
          <button
            onClick={() => editor.chain().focus().toggleSuperscript().run()}
            className={compactBtn(editor.isActive("superscript"))}
            title={t("editor.toolbar.superscript")}
          >
            <SuperscriptIcon className="w-4 h-4" />
          </button>
        </>,
        2,
      )}

      {/* Clear formatting */}
      {railGroup(
        <button
          onClick={() => {
            editor.chain().focus().unsetAllMarks().clearNodes().run();
          }}
          className="h-[28px] w-[28px] inline-flex items-center justify-center rounded-[var(--tp-radius-control)] tp-rail-btn"
          title={t("editor.toolbar.clearFormatting")}
        >
          <Eraser className="w-4 h-4" />
        </button>,
        1,
      )}

      {railLabel(t("editor.toolbar.groups.insert"))}

      {/* Insert table + Link */}
      <div className="w-[64px] rounded-[var(--tp-radius-control)] border border-[var(--tp-b-1)] bg-[var(--tp-bg-2)] p-[2px] grid grid-cols-2 gap-[2px] justify-items-center">
        <button
          onClick={onInsertCustomTable}
          className={railBtn(false)}
          title={t("editor.toolbar.insertTable")}
        >
          <TableIcon className="w-4 h-4" />
        </button>

        <div ref={linkWrapRef} className="relative">
          <button
            onClick={openLinkPopover}
            className={railBtn(editor.isActive("link"))}
            title={`${t("editor.toolbar.link")} (${MOD_LABEL}+K)`}
          >
            <Link2 className="w-4 h-4" />
          </button>
        {linkOpen && (() => {
          const rect = linkWrapRef.current?.getBoundingClientRect();
          const top = rect ? rect.top : 0;
          const left = rect ? rect.left - 264 : 0; // 256px width + 8px gap
          return (
            <div
              className="p-2 rounded-[var(--tp-radius-card)] shadow-2xl flex flex-col gap-1.5"
              style={{
                position: "fixed",
                top,
                left,
                zIndex: "var(--tp-z-dialog)",
                width: "256px",
                background: "var(--tp-bg-2)",
                border: "1px solid var(--tp-b-2)",
              }}
            >
              <input
                autoFocus
                value={linkUrl}
                onChange={(event) => setLinkUrl(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applyLink();
                  }
                }}
                placeholder={t("editor.toolbar.linkUrlPlaceholder")}
                className="w-full px-2.5 py-1.5 rounded-[var(--tp-radius-control)] bg-[var(--tp-bg-1)] border border-[var(--tp-b-2)] text-[13px] text-[var(--tp-t-1)] outline-none focus:border-[var(--tp-accent)]"
              />
              <div className="flex items-center gap-1.5">
                <button
                  onClick={applyLink}
                  className="tp-accent-btn flex-1 h-7 rounded-[var(--tp-radius-control)] text-[13px] font-semibold whitespace-nowrap"
                >
                  {t("editor.toolbar.linkApply")}
                </button>
                {editor.isActive("link") && (
                  <>
                    <button
                      onClick={() => {
                        const href = editor.getAttributes("link").href;
                        if (href) {
                          void openUrl(href);
                        }
                      }}
                      className="h-7 w-7 inline-flex items-center justify-center rounded-[var(--tp-radius-control)] text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
                      title={t("editor.toolbar.linkOpen")}
                    >
                      <ExternalLink className="w-4 h-4" />
                    </button>
                    <button
                      onClick={removeLink}
                      className="h-7 w-7 inline-flex items-center justify-center rounded-[var(--tp-radius-control)] text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
                      title={t("editor.toolbar.linkRemove")}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })()}
        </div>
      </div>

      {railLabel(t("editor.toolbar.groups.history"))}

      {/* Undo / Redo */}
      {railGroup(
        <>
          <button
            onClick={() => editor.chain().focus().undo().run()}
            disabled={!editor.can().chain().focus().undo().run()}
            className={`${railBtn(false)} disabled:opacity-40`}
            title={`${t("editor.toolbar.undo")} (${UNDO_LABEL})`}
          >
            <Undo className="w-4 h-4" />
          </button>
          <button
            onClick={() => editor.chain().focus().redo().run()}
            disabled={!editor.can().chain().focus().redo().run()}
            className={`${railBtn(false)} disabled:opacity-40`}
            title={`${t("editor.toolbar.redo")} (${REDO_LABEL})`}
          >
            <Redo className="w-4 h-4" />
          </button>
        </>,
        2,
      )}
    </div>
  );
};
