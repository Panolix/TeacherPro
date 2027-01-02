import type { Editor as TipTapEditor } from "@tiptap/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { readText, writeHtml, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { DOMSerializer } from "@tiptap/pm/model";
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Highlighter,
  Link2,
  Eraser,
  Scissors,
  Copy as CopyIcon,
  ClipboardPaste,
  Table as TableIcon,
  ListChecks,
  Quote,
  Minus as MinusIcon,
  TextSelect,
  Sparkles,
  Languages,
  ChevronRight,
} from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import { buildContextMenuClassName } from "../../utils/contextMenu";
import { snapSelectionInsideTextblock } from "../../utils/editorSelection";
import { TRANSLATE_LANGUAGES } from "../../utils/translateLanguages";

export interface SelectedTextRange {
  from: number;
  to: number;
  selectedText: string;
}

export interface TableContextMenuState {
  x: number;
  y: number;
  showTableActions: boolean;
  showFormatActions: boolean;
  showInsertActions: boolean;
  aiSelection: SelectedTextRange | null;
}

interface Props {
  editor: TipTapEditor;
  menu: TableContextMenuState;
  onClose: () => void;
  aiEnabled: boolean;
  aiBusy: boolean;
  highlightColor: string;
  aiTranslateTargetLanguage: string | null;
  tableActionsEnabled: Record<string, boolean>;
  onInsertCustomTable: () => void;
  runAiSelectionAction: (
    mode: "rewrite" | "translate",
    selection?: SelectedTextRange | null,
    options?: { tone?: string; language?: string },
  ) => void;
}

/** Word-style, context-aware right-click menu for the lesson editor. */
export function EditorContextMenu({
  editor,
  menu,
  onClose,
  aiEnabled,
  aiBusy,
  highlightColor,
  aiTranslateTargetLanguage,
  tableActionsEnabled,
  onInsertCustomTable,
  runAiSelectionAction,
}: Props) {
  const { t } = useTranslation();
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: menu.x, y: menu.y });
  const [rewriteSubmenuOpen, setRewriteSubmenuOpen] = useState(false);
  const [translateSubmenuOpen, setTranslateSubmenuOpen] = useState(false);
  const [clipboardHasText, setClipboardHasText] = useState(false);
  const [, setEditorTick] = useState(0);

  // Re-render immediately on TipTap transactions so mini-toolbar active states
  // (Bold/Italic/Underline/Strike/Highlight/Link) flip on the exact click frame.
  useEffect(() => {
    if (!editor) return;
    const bump = () => setEditorTick((n) => n + 1);
    editor.on("transaction", bump);
    return () => {
      editor.off("transaction", bump);
    };
  }, [editor]);

  // A fresh menu instance always starts collapsed; probe the clipboard so the
  // insert menu only offers Paste when there is actually something to paste.
  useEffect(() => {
    setRewriteSubmenuOpen(false);
    setTranslateSubmenuOpen(false);
    setPos({ x: menu.x, y: menu.y });
    void readText()
      .then((text) => setClipboardHasText(!!text && !!text.trim()))
      .catch(() => setClipboardHasText(false));
  }, [menu]);

  // Move focus into the menu on open.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const first = menuRef.current?.querySelector<HTMLElement>(
        '[role="menuitem"]:not(:disabled)',
      );
      (first ?? menuRef.current)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [menu]);

  // Re-measure and flip/clamp upward whenever the menu opens or an inline
  // accordion expands so it stays fully visible instead of crushing to a strip.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    const pad = 8;
    let nextX = menu.x;
    let nextY = menu.y;
    if (nextX + rect.width + pad > vw) {
      nextX = Math.max(pad, vw - rect.width - pad);
    }
    if (nextX < pad) nextX = pad;
    if (nextY + rect.height + pad > vh) {
      nextY = Math.max(pad, vh - rect.height - pad);
    }
    if (nextY < pad) nextY = pad;
    setPos((prev) => (prev.x !== nextX || prev.y !== nextY ? { x: nextX, y: nextY } : prev));
  }, [menu, rewriteSubmenuOpen, translateSubmenuOpen]);

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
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

  const canRunAiContextActions = !!menu.aiSelection && !aiBusy && aiEnabled;
  const contextMenuItemClass = (active = false) =>
    `w-full inline-flex items-center justify-start gap-2 text-left h-[28px] px-2.5 text-[13px] leading-[18px] rounded-[var(--tp-radius-control)] hover:bg-[var(--tp-bg-4)] disabled:opacity-40 disabled:cursor-not-allowed ${
      active ? "text-[var(--tp-accent)]" : "text-[var(--tp-t-1)]"
    }`;
  const contextMenuMiniBtn = (active = false) =>
    `tp-cm-mini-btn h-[28px] w-[28px] inline-flex items-center justify-center rounded-[var(--tp-radius-control)] ${
      active ? "tp-rail-btn-active" : "tp-rail-btn"
    }`;

  const copySelectionToClipboard = async (): Promise<boolean> => {
    if (!editor) return false;
    const { from, to, empty } = editor.state.selection;
    if (empty) return false;
    const text = editor.state.doc.textBetween(from, to, "\n", "\n");

    // Also put a rich HTML flavour on the clipboard so pasting into Word /
    // other apps keeps bold, italic, lists, etc. Falls back to text only.
    try {
      const slice = editor.state.selection.content();
      const container = document.createElement("div");
      container.appendChild(
        DOMSerializer.fromSchema(editor.schema).serializeFragment(slice.content),
      );
      await writeHtml(container.innerHTML, text);
      setClipboardHasText(true);
      return true;
    } catch (error) {
      console.warn("Clipboard HTML write failed, falling back to text", error);
      try {
        await writeText(text);
        setClipboardHasText(true);
        return true;
      } catch (fallbackError) {
        console.warn("Clipboard write failed", fallbackError);
        return false;
      }
    }
  };

  const cutSelectionToClipboard = async () => {
    if (!editor) return;
    if (!(await copySelectionToClipboard())) return;
    editor.chain().focus().deleteSelection().run();
  };

  const pastePlainTextFromClipboard = async () => {
    if (!editor) return;
    let text = "";
    try {
      text = (await readText()) ?? "";
    } catch (error) {
      console.warn("Clipboard read failed", error);
      return;
    }
    if (!text.trim()) return;

    snapSelectionInsideTextblock(editor);

    const pastedLines = text.replace(/\r\n?/g, "\n").split("\n");
    if (pastedLines.length > 1 && pastedLines[pastedLines.length - 1] === "") {
      pastedLines.pop();
    }

    // Single line: insert as inline text at the cursor so it lands exactly
    // where clicked instead of opening a new paragraph (Word behaviour).
    if (pastedLines.length <= 1) {
      editor.chain().focus().insertContent({ type: "text", text: pastedLines[0] ?? "" }).run();
      return;
    }

    const blocks = pastedLines.map((line) =>
      line
        ? { type: "paragraph", content: [{ type: "text", text: line }] }
        : { type: "paragraph" },
    );

    // Replace the clicked empty block instead of inserting below it, so the
    // pasted text lands exactly on the clicked line.
    const { $from } = editor.state.selection;
    const parentBlock = $from.parent;
    const grandParent = $from.depth > 0 ? $from.node($from.depth - 1) : null;
    const shouldReplaceEmptyBlock =
      parentBlock.isTextblock &&
      parentBlock.content.size === 0 &&
      !!grandParent &&
      grandParent.childCount > 1;

    const chain = editor.chain().focus();
    if (shouldReplaceEmptyBlock) {
      chain.deleteRange({ from: $from.before($from.depth), to: $from.after($from.depth) });
    }
    chain.insertContent(blocks).run();
  };

  const runTableCommand = (runner: () => boolean) => {
    if (!editor) return;
    runner();
    onClose();
  };

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="Editor context menu"
      tabIndex={-1}
      data-editor-context-menu=""
      onKeyDown={handleMenuKeyDown}
      className={buildContextMenuClassName(
        `z-[var(--tp-z-popover)] print:hidden ${
          menu.showTableActions
            ? "min-w-[240px]"
            : menu.showFormatActions
              ? "min-w-[260px]"
              : "min-w-[190px]"
        }`,
      )}
      style={{
        top: pos.y,
        left: pos.x,
        maxHeight: "calc(100vh - 16px)",
      }}
      onClick={(event) => event.stopPropagation()}
    >
      {menu.showFormatActions && (
        <>
          {/* Word-style mini format bar (congruent outlined groups) */}
          <div className="flex items-center gap-1.5 px-1 pt-0.5 pb-1">
            <div className="flex items-center gap-0.5 rounded-[var(--tp-radius-control)] border border-[var(--tp-b-1)] bg-[var(--tp-bg-2)] p-0.5">
              <button
                type="button"
                title={t("editor.toolbar.bold")}
                aria-label={t("editor.toolbar.bold")}
                aria-pressed={editor!.isActive("bold")}
                onClick={() => editor!.chain().focus().toggleBold().run()}
                className={contextMenuMiniBtn(editor!.isActive("bold"))}
              >
                <Bold className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title={t("editor.toolbar.italic")}
                aria-label={t("editor.toolbar.italic")}
                aria-pressed={editor!.isActive("italic")}
                onClick={() => editor!.chain().focus().toggleItalic().run()}
                className={contextMenuMiniBtn(editor!.isActive("italic"))}
              >
                <Italic className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title={t("editor.toolbar.underline")}
                aria-label={t("editor.toolbar.underline")}
                aria-pressed={editor!.isActive("underline")}
                onClick={() => editor!.chain().focus().toggleUnderline().run()}
                className={contextMenuMiniBtn(editor!.isActive("underline"))}
              >
                <Underline className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title={t("editor.toolbar.strikethrough")}
                aria-label={t("editor.toolbar.strikethrough")}
                aria-pressed={editor!.isActive("strike")}
                onClick={() => editor!.chain().focus().toggleStrike().run()}
                className={contextMenuMiniBtn(editor!.isActive("strike"))}
              >
                <Strikethrough className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title={t("editor.contextMenu.highlight")}
                aria-label={t("editor.contextMenu.highlight")}
                aria-pressed={editor!.isActive("highlight")}
                onClick={() => {
                  if (editor!.isActive("highlight")) {
                    editor!.chain().focus().unsetHighlight().run();
                  } else {
                    editor!.chain().focus().setHighlight({ color: highlightColor }).run();
                  }
                }}
                className={contextMenuMiniBtn(editor!.isActive("highlight"))}
              >
                <Highlighter className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-0.5 rounded-[var(--tp-radius-control)] border border-[var(--tp-b-1)] bg-[var(--tp-bg-2)] p-0.5">
              <button
                type="button"
                title={t("editor.toolbar.link")}
                aria-label={t("editor.toolbar.link")}
                aria-pressed={editor!.isActive("link")}
                onClick={() => {
                  onClose();
                  window.dispatchEvent(new CustomEvent("tp:open-link-popover"));
                }}
                className={contextMenuMiniBtn(editor!.isActive("link"))}
              >
                <Link2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title={t("editor.contextMenu.removeFormatting")}
                aria-label={t("editor.contextMenu.removeFormatting")}
                onClick={() => {
                  editor!.chain().focus().unsetAllMarks().clearNodes().run();
                  onClose();
                }}
                className={contextMenuMiniBtn(false)}
              >
                <Eraser className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </>
      )}

      {menu.showFormatActions && <div className="h-px bg-[var(--tp-b-1)] my-0" />}

      {/* Clipboard actions — below the format bar, Word-style */}
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void cutSelectionToClipboard();
          onClose();
        }}
        disabled={editor!.state.selection.empty}
        className={contextMenuItemClass(false)}
      >
        <Scissors className="w-3.5 h-3.5 shrink-0" />
        {t("editor.contextMenu.cut")}
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void copySelectionToClipboard();
          onClose();
        }}
        disabled={editor!.state.selection.empty}
        className={contextMenuItemClass(false)}
      >
        <CopyIcon className="w-3.5 h-3.5 shrink-0" />
        {t("editor.contextMenu.copy")}
      </button>
      {(!menu.showInsertActions || clipboardHasText) && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            void pastePlainTextFromClipboard();
            onClose();
          }}
          className={contextMenuItemClass(false)}
        >
          <ClipboardPaste className="w-3.5 h-3.5 shrink-0" />
          {t("editor.contextMenu.paste")}
        </button>
      )}

      {(menu.showInsertActions ||
        menu.showTableActions ||
        (aiEnabled && menu.aiSelection)) && (
        <div className="h-px bg-[var(--tp-b-1)] my-0.5" />
      )}

      {menu.showInsertActions && (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              onInsertCustomTable();
            }}
            className={contextMenuItemClass(false)}
          >
            <TableIcon className="w-3.5 h-3.5 shrink-0" />
            {t("editor.toolbar.insertTable")}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              editor!.chain().focus().toggleTaskList().run();
            }}
            className={contextMenuItemClass(false)}
          >
            <ListChecks className="w-3.5 h-3.5 shrink-0" />
            {t("editor.toolbar.taskList")}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              editor!.chain().focus().toggleBlockquote().run();
            }}
            className={contextMenuItemClass(false)}
          >
            <Quote className="w-3.5 h-3.5 shrink-0" />
            {t("editor.toolbar.blockquote")}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              editor!.chain().focus().setHorizontalRule().run();
            }}
            className={contextMenuItemClass(false)}
          >
            <MinusIcon className="w-3.5 h-3.5 shrink-0" />
            {t("editor.toolbar.horizontalRule")}
          </button>

          <div className="h-px bg-[var(--tp-b-1)] my-0.5" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              editor!.chain().focus().selectAll().run();
            }}
            className={contextMenuItemClass(false)}
          >
            <TextSelect className="w-3.5 h-3.5 shrink-0" />
            {t("editor.contextMenu.selectAll")}
          </button>
        </>
      )}

      {menu.showTableActions && (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => runTableCommand(() => editor!.chain().focus().addRowBefore().run())}
            disabled={!tableActionsEnabled.addRowBefore}
            className={contextMenuItemClass(false)}
          >
            {t("editor.tableContextMenu.insertRowAbove")}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => runTableCommand(() => editor!.chain().focus().addRowAfter().run())}
            disabled={!tableActionsEnabled.addRowAfter}
            className={contextMenuItemClass(false)}
          >
            {t("editor.tableContextMenu.insertRowBelow")}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => runTableCommand(() => editor!.chain().focus().addColumnBefore().run())}
            disabled={!tableActionsEnabled.addColumnBefore}
            className={contextMenuItemClass(false)}
          >
            {t("editor.tableContextMenu.insertColumnLeft")}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => runTableCommand(() => editor!.chain().focus().addColumnAfter().run())}
            disabled={!tableActionsEnabled.addColumnAfter}
            className={contextMenuItemClass(false)}
          >
            {t("editor.tableContextMenu.insertColumnRight")}
          </button>

          <div className="h-px bg-[var(--tp-b-1)] my-0.5" />
        </>
      )}

      {aiEnabled && menu.aiSelection && (
        <>
          {/* ── Rewrite submenu ─────────────────────────────────── */}
          <button
            type="button"
            role="menuitem"
            aria-expanded={rewriteSubmenuOpen}
            onClick={(e) => {
              e.stopPropagation();
              setRewriteSubmenuOpen((v) => !v);
              setTranslateSubmenuOpen(false);
            }}
            disabled={!canRunAiContextActions}
            className="w-full inline-flex items-center justify-between gap-2 text-left h-[28px] px-2.5 text-[13px] leading-[18px] text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] rounded-[var(--tp-radius-control)] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <span className="inline-flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-[var(--tp-accent)]" />
              {t("editor.aiMenu.aiRewrite")}
            </span>
            <ChevronRight className={`w-3.5 h-3.5 text-[var(--tp-t-3)] transition-transform ${rewriteSubmenuOpen ? "rotate-90" : ""}`} />
          </button>
          {rewriteSubmenuOpen && (
            <div className="ml-5 flex flex-col">
              {(
                [
                  { tone: "improve",  label: t("editor.aiMenu.improve") },
                  { tone: "formal",   label: t("editor.aiMenu.moreFormal") },
                  { tone: "casual",   label: t("editor.aiMenu.moreCasual") },
                  { tone: "simple",   label: t("editor.aiMenu.simpler") },
                  { tone: "engaging", label: t("editor.aiMenu.moreEngaging") },
                  { tone: "concise",  label: t("editor.aiMenu.moreConcise") },
                ] as const
              ).map(({ tone, label }) => (
                <button
                  key={tone}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onClose();
                    setRewriteSubmenuOpen(false);
                    void runAiSelectionAction("rewrite", menu!.aiSelection, { tone });
                  }}
                  disabled={!canRunAiContextActions}
                  className="w-full inline-flex items-center text-left h-[28px] px-2.5 text-[13px] leading-[18px] text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)] rounded-[var(--tp-radius-control)] disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {/* ── Translate submenu ────────────────────────────────── */}
          <button
            type="button"
            role="menuitem"
            aria-expanded={translateSubmenuOpen}
            onClick={(e) => {
              e.stopPropagation();
              setTranslateSubmenuOpen((v) => !v);
              setRewriteSubmenuOpen(false);
            }}
            disabled={!canRunAiContextActions}
            className="w-full inline-flex items-center justify-between gap-2 text-left h-[28px] px-2.5 text-[13px] leading-[18px] text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] rounded-[var(--tp-radius-control)] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <span className="inline-flex items-center gap-2">
              <Languages className="w-3.5 h-3.5 text-[var(--tp-accent)]" />
              {t("editor.aiMenu.aiTranslate")}
            </span>
            <ChevronRight className={`w-3.5 h-3.5 text-[var(--tp-t-3)] transition-transform ${translateSubmenuOpen ? "rotate-90" : ""}`} />
          </button>
          {translateSubmenuOpen && (
            <div className="ml-5 flex flex-col">
              {/* configured language first */}
              {aiTranslateTargetLanguage && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onClose();
                    setTranslateSubmenuOpen(false);
                    void runAiSelectionAction("translate", menu!.aiSelection, { language: aiTranslateTargetLanguage });
                  }}
                  disabled={!canRunAiContextActions}
                  className="w-full inline-flex items-center text-left h-[28px] px-2.5 text-[13px] leading-[18px] text-[var(--tp-accent)] hover:bg-[var(--tp-bg-4)] rounded-[var(--tp-radius-control)] disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {aiTranslateTargetLanguage} ★
                </button>
              )}
              {TRANSLATE_LANGUAGES
                .filter(({ name }) => name !== aiTranslateTargetLanguage)
                .map(({ code, name }) => (
                  <button
                    key={code}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onClose();
                      setTranslateSubmenuOpen(false);
                      void runAiSelectionAction("translate", menu!.aiSelection, { language: name });
                    }}
                    disabled={!canRunAiContextActions}
                    className="w-full inline-flex items-center text-left h-[28px] px-2.5 text-[13px] leading-[18px] text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)] rounded-[var(--tp-radius-control)] disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {t(`languages.${code}`)}
                  </button>
                ))}
            </div>
          )}
        </>
      )}

      {menu.showTableActions && aiEnabled && menu.aiSelection && (
        <div className="h-px bg-[var(--tp-b-1)] my-0.5" />
      )}

      {menu.showTableActions && (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => runTableCommand(() => editor!.chain().focus().deleteRow().run())}
            disabled={!tableActionsEnabled.deleteRow}
            className="tp-ctx-danger w-full inline-flex items-center text-left h-[28px] px-2.5 text-[13px] leading-[18px] text-red-400 hover:bg-[var(--tp-danger-tint)] rounded-[var(--tp-radius-control)] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {t("editor.tableContextMenu.deleteRow")}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => runTableCommand(() => editor!.chain().focus().deleteColumn().run())}
            disabled={!tableActionsEnabled.deleteColumn}
            className="tp-ctx-danger w-full inline-flex items-center text-left h-[28px] px-2.5 text-[13px] leading-[18px] text-red-400 hover:bg-[var(--tp-danger-tint)] rounded-[var(--tp-radius-control)] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {t("editor.tableContextMenu.deleteColumn")}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => runTableCommand(() => editor!.chain().focus().deleteTable().run())}
            disabled={!tableActionsEnabled.deleteTable}
            className="tp-ctx-danger w-full inline-flex items-center text-left h-[28px] px-2.5 text-[13px] leading-[18px] text-red-400 hover:bg-[var(--tp-danger-tint)] rounded-[var(--tp-radius-control)] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {t("editor.tableContextMenu.deleteTable")}
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}