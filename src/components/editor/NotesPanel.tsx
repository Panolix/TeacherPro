import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import Highlight from "@tiptap/extension-highlight";
import Placeholder from "@tiptap/extension-placeholder";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { ask } from "@tauri-apps/plugin-dialog";
import {
  Bold,
  Check,
  ChevronDown,
  FileText,
  Highlighter,
  Italic,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Pin,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Trash2,
  Underline as UnderlineIcon,
  Undo2,
  X,
} from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import {
  parseLessonNotes,
  serializeLessonNotes,
  type NoteReminder,
} from "./notesFormat";

interface Props {
  open: boolean;
  notes: string;
  onChange: (value: string) => void;
  onClose: () => void;
}

const REMINDER_TAG_STYLE: Record<NoteReminder["tag"], string> = {
  prep: "text-cyan-300",
  student: "text-amber-300",
  followup: "text-emerald-300",
};

function ToolbarBtn({
  active = false,
  disabled = false,
  title,
  onClick,
  children,
}: {
  active?: boolean;
  disabled?: boolean;
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={`inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[var(--tp-radius-control)] transition-colors disabled:opacity-35 disabled:cursor-default ${
        active
          ? "bg-[var(--tp-accent-tint)] text-[var(--tp-accent)]"
          : "text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
      }`}
    >
      {children}
    </button>
  );
}

/** Slide-in lesson notes panel with live TipTap WYSIWYG Markdown and pinned reminders. */
export function NotesPanel({ open, notes, onChange, onClose }: Props) {
  const { t } = useTranslation();
  const parsedInitial = parseLessonNotes(notes);
  const [reminders, setReminders] = useState<NoteReminder[]>(parsedInitial.reminders);
  const [remindersOpen, setRemindersOpen] = useState(false);
  const [newReminderText, setNewReminderText] = useState("");
  const [newReminderTag, setNewReminderTag] = useState<NoteReminder["tag"]>("prep");
  const lastEmittedRef = useRef<string>(notes);
  const remindersRef = useRef<NoteReminder[]>(reminders);
  remindersRef.current = reminders;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        link: false,
        underline: false,
      }),
      Underline,
      Highlight.configure({ multicolor: false }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({
        placeholder: t("editor.panels.notesPlaceholder"),
      }),
    ],
    content: parsedInitial.html,
    onUpdate: ({ editor: ed }) => {
      const serialized = serializeLessonNotes({
        html: ed.getHTML(),
        reminders: remindersRef.current,
      });
      lastEmittedRef.current = serialized;
      onChange(serialized);
    },
  });

  // Sync external lesson switches without resetting our own edits.
  useEffect(() => {
    if (notes === lastEmittedRef.current) return;
    lastEmittedRef.current = notes;
    const parsed = parseLessonNotes(notes);
    setReminders(parsed.reminders);
    remindersRef.current = parsed.reminders;
    if (editor && editor.getHTML() !== parsed.html) {
      editor.commands.setContent(parsed.html, { emitUpdate: false });
    }
  }, [notes, editor]);

  const commitReminders = (next: NoteReminder[]) => {
    setReminders(next);
    remindersRef.current = next;
    const serialized = serializeLessonNotes({
      html: editor?.getHTML() ?? "",
      reminders: next,
    });
    lastEmittedRef.current = serialized;
    onChange(serialized);
  };

  const addReminder = () => {
    const text = newReminderText.trim();
    if (!text) return;
    const item: NoteReminder = {
      id: `rem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tag: newReminderTag,
      text,
      pinned: reminders.length === 0,
      done: false,
    };
    commitReminders([item, ...reminders]);
    setNewReminderText("");
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const activeBlock = editor?.isActive("heading", { level: 1 })
    ? "h1"
    : editor?.isActive("heading", { level: 2 })
      ? "h2"
      : editor?.isActive("heading", { level: 3 })
        ? "h3"
        : "p";

  const pinnedReminder = reminders.find((r) => r.pinned) ?? reminders[0] ?? null;
  const hasContent = Boolean(notes.trim() || reminders.length > 0);

  const tagLabel = (tag: NoteReminder["tag"]) => {
    if (tag === "student") return t("editor.panels.reminderStudent");
    if (tag === "followup") return t("editor.panels.reminderFollowup");
    return t("editor.panels.reminderPrep");
  };

  return (
    <div
      inert={!open}
      aria-hidden={!open}
      role="dialog"
      aria-label={t("editor.panels.notes")}
      className={`fixed left-0 top-0 bottom-0 z-[var(--tp-z-drawer)] w-[336px] max-w-[336px] print:hidden flex flex-col transition-transform duration-300 ease-in-out ${
        open ? "translate-x-0" : "-translate-x-full"
      }`}
    >
      <div className="flex flex-col h-full border-r border-[var(--tp-b-1)] bg-[var(--tp-bg-1)] shadow-2xl">
        {/* 48px Header matching TopBar & SidebarMinimal */}
        <div className="flex h-[var(--tp-topbar-h)] shrink-0 items-center gap-2 border-b border-[var(--tp-b-1)] px-3">
          <FileText className="w-4 h-4 shrink-0 text-[var(--tp-accent)]" />
          <span className="flex-1 truncate text-[14px] font-semibold text-[var(--tp-t-1)]">
            {t("editor.panels.notes")}
          </span>
          <button
            type="button"
            disabled={!hasContent}
            onClick={() => {
              if (!hasContent) return;
              void ask(t("editor.panels.clearNotesConfirm"), {
                title: t("editor.panels.clearNotes"),
                kind: "warning",
              })
                .then((confirmed) => {
                  if (!confirmed) return;
                  editor?.commands.setContent("", { emitUpdate: false });
                  setReminders([]);
                  remindersRef.current = [];
                  lastEmittedRef.current = "";
                  onChange("");
                })
                .catch((error) => {
                  console.error("Could not confirm clearing notes:", error);
                });
            }}
            title={t("editor.panels.clearNotes")}
            aria-label={t("editor.panels.clearNotes")}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--tp-radius-control)] transition-colors text-[var(--tp-t-3)] hover:bg-[rgba(244,67,54,0.12)] hover:text-[#f87171] disabled:opacity-35 disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-[var(--tp-t-3)]"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onClose()}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--tp-radius-control)] text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
            title={t("editor.panels.closeNotes")}
            aria-label={t("editor.panels.closeNotes")}
          >
            <X className="h-[18px] w-[18px]" strokeWidth={2.15} />
          </button>
        </div>

        {/* Collapsible Pinned Reminders strip */}
        <div className="shrink-0 border-b border-[var(--tp-b-1)] bg-[var(--tp-bg-2)] px-3 py-1.5">
          <button
            type="button"
            onClick={() => setRemindersOpen((prev) => !prev)}
            className="flex h-6 w-full items-center gap-2 text-left"
          >
            <Pin className="h-3.5 w-3.5 shrink-0 text-[var(--tp-accent)]" />
            <span className="flex-1 truncate text-[13px] font-medium text-[var(--tp-t-1)]">
              {pinnedReminder ? pinnedReminder.text : t("editor.panels.noPinnedReminder")}
            </span>
            {reminders.length > 0 && (
              <span className="inline-flex h-[20px] min-w-[24px] items-center justify-center rounded-[var(--tp-radius-control)] border border-[var(--tp-b-1)] bg-[var(--tp-bg-1)] px-1.5 text-[13px] font-medium text-[var(--tp-t-3)] tabular-nums">
                {reminders.length}
              </span>
            )}
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 text-[var(--tp-t-3)] transition-transform ${
                remindersOpen ? "rotate-180" : ""
              }`}
            />
          </button>

          {remindersOpen && (
            <div className="mt-2 space-y-1.5 pb-1">
              {reminders.map((rem) => (
                <div
                  key={rem.id}
                  className={`flex items-start gap-2 rounded-[var(--tp-radius-control)] border px-2 py-1.5 bg-[var(--tp-bg-1)] ${
                    rem.pinned ? "border-[var(--tp-accent)]/45" : "border-[var(--tp-b-1)]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      commitReminders(
                        reminders.map((r) => (r.id === rem.id ? { ...r, done: !r.done } : r)),
                      )
                    }
                    aria-label="Toggle reminder done"
                    className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors ${
                      rem.done
                        ? "border-[var(--tp-accent)] bg-[var(--tp-accent)] text-[#06131c]"
                        : "border-[var(--tp-b-3)] bg-transparent"
                    }`}
                  >
                    {rem.done && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <span className={`text-[13px] font-medium ${REMINDER_TAG_STYLE[rem.tag]}`}>
                      {tagLabel(rem.tag)}
                    </span>
                    <p
                      className={`text-[13px] leading-snug text-[var(--tp-t-1)] ${
                        rem.done ? "line-through opacity-50" : ""
                      }`}
                    >
                      {rem.text}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        commitReminders(
                          reminders.map((r) => ({ ...r, pinned: r.id === rem.id ? !r.pinned : false })),
                        )
                      }
                      title="Pin"
                      className={`inline-flex h-5 w-5 items-center justify-center rounded-[4px] hover:bg-[var(--tp-bg-4)] ${
                        rem.pinned ? "text-[var(--tp-accent)]" : "text-[var(--tp-t-3)]"
                      }`}
                    >
                      <Pin className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => commitReminders(reminders.filter((r) => r.id !== rem.id))}
                      title="Delete"
                      className="inline-flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--tp-t-3)] hover:bg-[rgba(244,67,54,0.12)] hover:text-[#f87171]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))}

              <div className="flex items-center gap-1.5 pt-0.5">
                <select
                  value={newReminderTag}
                  onChange={(e) => setNewReminderTag(e.target.value as NoteReminder["tag"])}
                  aria-label="Reminder tag"
                  className="h-[28px] rounded-[var(--tp-radius-control)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-1)] px-1.5 text-[13px] text-[var(--tp-t-1)] outline-none focus:border-[var(--tp-accent)]"
                >
                  <option value="prep">{t("editor.panels.reminderPrep")}</option>
                  <option value="student">{t("editor.panels.reminderStudent")}</option>
                  <option value="followup">{t("editor.panels.reminderFollowup")}</option>
                </select>
                <input
                  type="text"
                  value={newReminderText}
                  onChange={(e) => setNewReminderText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addReminder();
                    }
                  }}
                  placeholder={t("editor.panels.addReminder")}
                  className="min-w-0 flex-1 h-7 rounded-[var(--tp-radius-control)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-1)] px-2 text-[13px] text-[var(--tp-t-1)] outline-none placeholder:text-[var(--tp-t-3)] focus:border-[var(--tp-accent)]"
                />
                <button
                  type="button"
                  disabled={!newReminderText.trim()}
                  onClick={addReminder}
                  className="h-7 shrink-0 rounded-[var(--tp-radius-control)] bg-[var(--tp-accent)] px-2.5 text-[13px] font-semibold text-[#06131c] hover:bg-[var(--tp-accent-hover)] disabled:opacity-40"
                >
                  +
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Unified grouped 2-row formatting toolbar (zero dead split gap) */}
        {editor && (
          <div className="shrink-0 space-y-1.5 border-b border-[var(--tp-b-1)] bg-[var(--tp-bg-1)] px-3 py-2">
            <div className="flex items-center gap-1.5">
              <select
                value={activeBlock}
                aria-label="Text style"
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "p") editor.chain().focus().setParagraph().run();
                  else editor.chain().focus().toggleHeading({ level: Number(v[1]) as 1 | 2 | 3 }).run();
                }}
                className="h-[28px] min-w-[66px] rounded-[var(--tp-radius-control)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-2)] px-2 text-[13px] font-medium text-[var(--tp-t-1)] outline-none focus:border-[var(--tp-accent)]"
              >
                <option value="p">Text</option>
                <option value="h1">H1</option>
                <option value="h2">H2</option>
                <option value="h3">H3</option>
              </select>

              <div className="flex flex-1 items-center justify-between rounded-[var(--tp-radius-control)] border border-[var(--tp-b-1)] bg-[var(--tp-bg-2)] p-0.5">
                <ToolbarBtn
                  active={editor.isActive("bold")}
                  title="Bold"
                  onClick={() => editor.chain().focus().toggleBold().run()}
                >
                  <Bold className="h-3.5 w-3.5" />
                </ToolbarBtn>
                <ToolbarBtn
                  active={editor.isActive("italic")}
                  title="Italic"
                  onClick={() => editor.chain().focus().toggleItalic().run()}
                >
                  <Italic className="h-3.5 w-3.5" />
                </ToolbarBtn>
                <ToolbarBtn
                  active={editor.isActive("underline")}
                  title="Underline"
                  onClick={() => editor.chain().focus().toggleUnderline().run()}
                >
                  <UnderlineIcon className="h-3.5 w-3.5" />
                </ToolbarBtn>
                <ToolbarBtn
                  active={editor.isActive("strike")}
                  title="Strikethrough"
                  onClick={() => editor.chain().focus().toggleStrike().run()}
                >
                  <Strikethrough className="h-3.5 w-3.5" />
                </ToolbarBtn>
                <ToolbarBtn
                  active={editor.isActive("highlight")}
                  title="Highlight"
                  onClick={() => editor.chain().focus().toggleHighlight().run()}
                >
                  <Highlighter className="h-3.5 w-3.5" />
                </ToolbarBtn>
                <ToolbarBtn
                  title="Clear formatting"
                  onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}
                >
                  <RemoveFormatting className="h-3.5 w-3.5" />
                </ToolbarBtn>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="flex flex-1 items-center justify-between rounded-[var(--tp-radius-control)] border border-[var(--tp-b-1)] bg-[var(--tp-bg-2)] p-0.5">
                <ToolbarBtn
                  active={editor.isActive("bulletList")}
                  title="Bullet list"
                  onClick={() => editor.chain().focus().toggleBulletList().run()}
                >
                  <List className="h-3.5 w-3.5" />
                </ToolbarBtn>
                <ToolbarBtn
                  active={editor.isActive("orderedList")}
                  title="Numbered list"
                  onClick={() => editor.chain().focus().toggleOrderedList().run()}
                >
                  <ListOrdered className="h-3.5 w-3.5" />
                </ToolbarBtn>
                <ToolbarBtn
                  active={editor.isActive("taskList")}
                  title="Checklist"
                  onClick={() => editor.chain().focus().toggleTaskList().run()}
                >
                  <ListTodo className="h-3.5 w-3.5" />
                </ToolbarBtn>
                <ToolbarBtn
                  active={editor.isActive("blockquote")}
                  title="Quote"
                  onClick={() => editor.chain().focus().toggleBlockquote().run()}
                >
                  <Quote className="h-3.5 w-3.5" />
                </ToolbarBtn>
                <ToolbarBtn
                  title="Divider"
                  onClick={() => editor.chain().focus().setHorizontalRule().run()}
                >
                  <Minus className="h-3.5 w-3.5" />
                </ToolbarBtn>
              </div>

              <div className="flex shrink-0 items-center rounded-[var(--tp-radius-control)] border border-[var(--tp-b-1)] bg-[var(--tp-bg-2)] p-0.5">
                <ToolbarBtn
                  disabled={!editor.can().undo()}
                  title="Undo"
                  onClick={() => editor.chain().focus().undo().run()}
                >
                  <Undo2 className="h-3.5 w-3.5" />
                </ToolbarBtn>
                <ToolbarBtn
                  disabled={!editor.can().redo()}
                  title="Redo"
                  onClick={() => editor.chain().focus().redo().run()}
                >
                  <Redo2 className="h-3.5 w-3.5" />
                </ToolbarBtn>
              </div>
            </div>
          </div>
        )}

        {/* Live WYSIWYG Editor Surface */}
        <div className="tp-notes-editor min-h-0 flex-1 overflow-y-auto bg-[var(--tp-bg-1)] px-4 py-3 [scrollbar-width:thin] [scrollbar-color:var(--tp-scrollbar-thumb)_var(--tp-scrollbar-track)] [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-[var(--tp-scrollbar-track)] [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-[var(--tp-scrollbar-thumb)]">
          <EditorContent editor={editor} />
        </div>
      </div>
    </div>
  );
}
