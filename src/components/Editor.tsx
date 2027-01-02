import { useEditor, EditorContent, type Editor as TipTapEditor, type JSONContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableHeader } from "@tiptap/extension-table-header";
import { Placeholder } from "@tiptap/extension-placeholder";
import Color from "@tiptap/extension-color";
import Highlight from "@tiptap/extension-highlight";
import UnderlineExtension from "@tiptap/extension-underline";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { useAppStore } from "../store";
import { useShallow } from "zustand/react/shallow";
import { useTranslation } from "../i18n/useTranslation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LessonMetadata, LessonData } from "../store";
import { MaterialLink } from "./extensions/MaterialLink";
import { TextStyle, FontFamily } from "@tiptap/extension-text-style";
import { FontSize } from "./extensions/FontSize";
import { UnderlineColor } from "./extensions/UnderlineColor";
import { formatIsoToEuropeanDate, parseEuropeanDateToIso } from "../utils/dates";
import { alertT, lessonIdentityRegistry } from "../store/helpers";
import { normalizeColorForPicker } from "../utils/colors";
import { snapSelectionInsideTextblock } from "../utils/editorSelection";
import { registerCloseFlusher } from "../utils/closeFlush";
import { lessonDocumentKey } from "../utils/lessonIdentity";
import { useLessonMetadata } from "./editor/useLessonMetadata";
import { AppLink, WordStyleTextAlign } from "./editor/editorExtensions";
import { MenuBar } from "./editor/MenuBar";
import { LessonPdfPreviewModal } from "./editor/LessonPdfPreviewModal";
import { useLessonPdf } from "./editor/useLessonPdf";
import { EditorContextMenu, type TableContextMenuState } from "./editor/EditorContextMenu";
import { NotesPanel } from "./editor/NotesPanel";
import { MethodBankPanel } from "./editor/MethodBankPanel";
import { AiChatPanel } from "./editor/AiChatPanel";
import { CitationPreviewModal } from "./editor/CitationPreviewModal";
import { parseGradeFromClassName } from "./editor/ragQueryHints";
import type { RagCitation } from "./editor/aiChatHelpers";
import { DraftGeneratorDialog } from "./editor/DraftGeneratorDialog";
import { CustomTableDialog, type CustomTableDialogState } from "./editor/CustomTableDialog";
import {
  buildCustomTableContent,
  resolveAfterTableInsertPos,
} from "./editor/tableInsertHelpers";
import { SlashMethodMenu } from "./editor/SlashMethodMenu";
import { LessonMetadataBar } from "./editor/LessonMetadataBar";
import { useEditorAiChat } from "./editor/useEditorAiChat";
import { useEditorMethodAndDrop } from "./editor/useEditorMethodAndDrop";
import { clampContextMenuPosition } from "../utils/contextMenu";

export function Editor() {
  const {
    activeFileContent,
    activeFilePath,
    saveActiveLesson,
    saveLessonAtPath,
    vaultPath,
    draggedMaterial,
    setDraggedMaterial,
    pendingMaterialDrop,
    setPendingMaterialDrop,
    logDebug,
    subjects,
    aiEnabled,
    setAiStatusMessage,
    aiV3ChatModelId,
    aiV3RewriteModelId,
    aiV3ContextSize,
    aiChatHistoryLimit,
    aiTemperature,
    aiSystemPrompt,
    aiThinkingEnabled,
    setAiThinkingEnabled,
    aiPersistChats,
    aiTranslateTargetLanguage,
    aiRagRerankEnabled,
    defaultLessonTableBodyRows,
    setEditorActions,
    setDocumentSaveState,
    lessonZoomMode,
    lessonZoomFixed,
    lessonFitZoom,
    setLessonZoomMode,
    setLessonZoomFixed,
    setLessonFitZoom,
    language,

    subjectDatabases,
    loreBridgeEnabled,
    loreBridgeVaultDir,
    loreBridgeBinaryPath,
    loreBridgeHybrid,
    loreBridgeIncludeSolutions,
    activeChatSource,
    activeChatDb,
    activeChatGrade,
    activeChatTopic,
    activeChatFile,
    activeLoreBook,
    activeLoreSubject,
    activeLoreKind,
    setActiveChatSource,
    setActiveChatDb,
    setActiveChatGrade,
    setActiveChatTopic,
    setActiveChatFile,
    setActiveLoreBook,
    setActiveLoreSubject,
    setActiveLoreKind,
    setChatContextBudget,
    setSubjectDatabases,
  } = useAppStore(
    useShallow((s) => ({
      activeFileContent: s.activeFileContent,
      activeFilePath: s.activeFilePath,
      saveActiveLesson: s.saveActiveLesson,
      saveLessonAtPath: s.saveLessonAtPath,
      vaultPath: s.vaultPath,
      draggedMaterial: s.draggedMaterial,
      setDraggedMaterial: s.setDraggedMaterial,
      pendingMaterialDrop: s.pendingMaterialDrop,
      setPendingMaterialDrop: s.setPendingMaterialDrop,
      logDebug: s.logDebug,
      subjects: s.subjects,
      aiEnabled: s.aiEnabled,
      setAiStatusMessage: s.setAiStatusMessage,
      aiV3ChatModelId: s.aiV3ChatModelId,
      aiV3RewriteModelId: s.aiV3RewriteModelId,
      aiV3ContextSize: s.aiV3ContextSize,
      aiChatHistoryLimit: s.aiChatHistoryLimit,
      aiTemperature: s.aiTemperature,
      aiSystemPrompt: s.aiSystemPrompt,
      aiThinkingEnabled: s.aiThinkingEnabled,
      setAiThinkingEnabled: s.setAiThinkingEnabled,
      aiPersistChats: s.aiPersistChats,
      aiTranslateTargetLanguage: s.aiTranslateTargetLanguage,
      aiRagRerankEnabled: s.aiRagRerankEnabled,
      defaultLessonTableBodyRows: s.defaultLessonTableBodyRows,
      setEditorActions: s.setEditorActions,
      setDocumentSaveState: s.setDocumentSaveState,
      lessonZoomMode: s.lessonZoomMode,
      lessonZoomFixed: s.lessonZoomFixed,
      lessonFitZoom: s.lessonFitZoom,
      setLessonZoomMode: s.setLessonZoomMode,
      setLessonZoomFixed: s.setLessonZoomFixed,
      setLessonFitZoom: s.setLessonFitZoom,
      language: s.language,
      subjectDatabases: s.subjectDatabases,
      loreBridgeEnabled: s.loreBridgeEnabled,
      loreBridgeVaultDir: s.loreBridgeVaultDir,
      loreBridgeBinaryPath: s.loreBridgeBinaryPath,
      loreBridgeHybrid: s.loreBridgeHybrid,
      loreBridgeIncludeSolutions: s.loreBridgeIncludeSolutions,
      activeChatSource: s.activeChatSource,
      activeChatDb: s.activeChatDb,
      activeChatGrade: s.activeChatGrade,
      activeChatTopic: s.activeChatTopic,
      activeChatFile: s.activeChatFile,
      activeLoreBook: s.activeLoreBook,
      activeLoreSubject: s.activeLoreSubject,
      activeLoreKind: s.activeLoreKind,
      setActiveChatSource: s.setActiveChatSource,
      setActiveChatDb: s.setActiveChatDb,
      setActiveChatGrade: s.setActiveChatGrade,
      setActiveChatTopic: s.setActiveChatTopic,
      setActiveChatFile: s.setActiveChatFile,
      setActiveLoreBook: s.setActiveLoreBook,
      setActiveLoreSubject: s.setActiveLoreSubject,
      setActiveLoreKind: s.setActiveLoreKind,
      setChatContextBudget: s.setChatContextBudget,
      setSubjectDatabases: s.setSubjectDatabases,
    })),
  );
  const { t } = useTranslation();
  const {
    subject, setSubject,
    className, setClassName,
    period, setPeriod,
    room, setRoom,
    topic, setTopic,
    lessonNotes, setLessonNotes,
    plannedForInput, setPlannedForInput, plannedCalendarMonth, setPlannedCalendarMonth,
  } = useLessonMetadata(activeFileContent, language);
  const [tableContextMenu, setTableContextMenu] = useState<TableContextMenuState | null>(null);
  const [customTableDialog, setCustomTableDialog] = useState<CustomTableDialogState | null>(null);
  const [draftDialogOpen, setDraftDialogOpen] = useState(false);
  const [plannedCalendarOpen, setPlannedCalendarOpen] = useState(false);
  const [subjectDropdownOpen, setSubjectDropdownOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [previewCitation, setPreviewCitation] = useState<RagCitation | null>(null);
  const [methodBankOpen, setMethodBankOpen] = useState(false);

  const paperScrollRef = useRef<HTMLDivElement | null>(null);
  // Last colors picked in the rail � reused for one-click re-application.
  const [highlightColor, setHighlightColor] = useState("#fef08a");
  const [textColor, setTextColor] = useState<string | null>(null);
  const [underlineColor, setUnderlineColor] = useState<string | null>(null);
  // Set briefly by the Mod+Shift+V keydown so the next paste inserts plain text.
  const plainPasteRef = useRef(false);

  // Auto-close chat when AI is turned off in settings.
  useEffect(() => {
    if (!aiEnabled) {
      setChatOpen(false);
    }
  }, [aiEnabled]);

  // Word-style shortcut: Mod+P starts the app print flow instead of the
  // webview's own print of the raw UI.
  useEffect(() => {
    const onPrintShortcut = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "p"
      ) {
        event.preventDefault();
        printRef.current();
      }
    };
    window.addEventListener("keydown", onPrintShortcut);
    return () => window.removeEventListener("keydown", onPrintShortcut);
  }, []);

  // Compute fit-to-width zoom: available width / paper width, clamped to [0.5, 2.0]
  // (ceiling 2.0 lets ultrawide windows fill the paper instead of leaving margins).
  useEffect(() => {
    const scroll = paperScrollRef.current;
    if (!scroll) return;

    const paperW =
      parseFloat(
        getComputedStyle(document.documentElement)
          .getPropertyValue("--tp-paper-w")
          .trim(),
      ) || 1118;

    const compute = () => {
      // Subtract horizontal padding (24px * 2) from scroll box for content area.
      const available = Math.max(0, scroll.clientWidth - 48);
      if (available <= 0) return;
      const raw = available / paperW;
      const clamped = Math.max(0.5, Math.min(2, raw));
      setLessonFitZoom(clamped);
    };

    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(scroll);
    return () => ro.disconnect();
  }, [setLessonFitZoom]);

  // Keyboard shortcuts: Cmd/Ctrl + = zoom in, - zoom out, 0 reset to Fit.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const target = e.target;
      if (target instanceof Element && target.closest("input, textarea, select")) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        const base = lessonZoomMode === "fit" ? lessonFitZoom : lessonZoomFixed;
        setLessonZoomFixed(Math.round((base + 0.1) * 100) / 100);
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        const base = lessonZoomMode === "fit" ? lessonFitZoom : lessonZoomFixed;
        setLessonZoomFixed(Math.round((base - 0.1) * 100) / 100);
      } else if (e.key === "0") {
        e.preventDefault();
        setLessonZoomMode("fit");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lessonZoomMode, lessonZoomFixed, lessonFitZoom, setLessonZoomMode, setLessonZoomFixed]);

  const effectiveZoom = lessonZoomMode === "fit" ? lessonFitZoom : lessonZoomFixed;

  const toggleChatPanel = useCallback(() => {
    setChatOpen((previous) => {
      const next = !previous;
      if (next) {
        setNotesOpen(false);
        setMethodBankOpen(false);
      }
      return next;
    });
  }, []);

  const toggleNotesPanel = useCallback(() => {
    setNotesOpen((previous) => {
      const next = !previous;
      if (next) {
        setChatOpen(false);
        setMethodBankOpen(false);
      }
      return next;
    });
  }, []);

  const toggleMethodBankPanel = useCallback(() => {
    setMethodBankOpen((previous) => {
      const next = !previous;
      if (next) {
        setChatOpen(false);
        setNotesOpen(false);
      }
      return next;
    });
  }, []);

  const closeEditorSidePanels = useCallback(() => {
    setChatOpen(false);
    setNotesOpen(false);
    setMethodBankOpen(false);
  }, []);

  const editorSurfaceRef = useRef<HTMLDivElement | null>(null);
  const lastSavedSnapshotRef = useRef<string>("");

  // -- Autosave machinery (ref-based, so typing no longer re-renders the tree) --
  const editorRef = useRef<TipTapEditor | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);
  // Even while the user is typing without a 1.8 s pause, force a save at
  // least this often so a crash cannot lose an unbounded editing session.
  const maxAutosaveTimerRef = useRef<number | null>(null);
  const MAX_AUTOSAVE_INTERVAL_MS = 15_000;
  // Latest document JSON, captured on every editor update. Lets the
  // switch/unmount flush read the outgoing document even after the editor
  // instance has been destroyed.
  const latestDocJsonRef = useRef<JSONContent | null>(null);
  // The vault path whose content the editor currently holds (set on load).
  const autosavePathRef = useRef<string | null>(null);
  // Stable document identity. A save-driven rename changes the path but not
  // the identity, so it must not reset the dirty/revision bookkeeping.
  const autosaveDocIdRef = useRef<string | null>(
    activeFileContent?.id ?? null,
  );
  // Latest autosave inputs. Updated after every commit; the flush reads it
  // during effect cleanup, i.e. while it still holds the outgoing lesson's
  // values (the sync effects for the incoming lesson have not run yet).
  const autosaveInputsRef = useRef<{
    subject: string;
    className: string;
    period: string;
    room: string;
    topic: string;
    plannedForInput: string;
    lessonNotes: string;
    lastKnownPlannedFor: string | null;
    baseMetadata: LessonMetadata | null;
    documentId: string | undefined;
  }>({
    subject,
    className,
    period,
    room,
    topic,
    plannedForInput,
    lessonNotes,
    lastKnownPlannedFor: activeFileContent?.metadata?.plannedFor ?? null,
    baseMetadata: activeFileContent?.metadata ?? null,
    documentId: activeFileContent?.id,
  });
  useEffect(() => {
    autosaveInputsRef.current = {
      subject,
      className,
      period,
      room,
      topic,
      plannedForInput,
      lessonNotes,
      lastKnownPlannedFor: activeFileContent?.metadata?.plannedFor ?? null,
      baseMetadata: activeFileContent?.metadata ?? null,
      documentId: activeFileContent?.id,
    };
  });

  // The metadata values as last persisted. Autosave triggers compare against
  // these so a timer that fires after merely *opening* a lesson (the metadata
  // sync effects re-arm the autosave on load) can never write to disk when
  // nothing actually changed � regardless of any JSON normalization noise
  // between the store object and editor.getJSON().
  const lastSavedMetaRef = useRef({
    subject: activeFileContent?.metadata?.subject || "",
    className: activeFileContent?.metadata?.className || "",
    period: activeFileContent?.metadata?.period || "",
    room: activeFileContent?.metadata?.room || "",
    topic: activeFileContent?.metadata?.topic || "",
    plannedFor: activeFileContent?.metadata?.plannedFor || null,
    notes: activeFileContent?.notes || "",
  });
  const docDirtyRef = useRef(false);
  // Incremented on every content/metadata change. A save that finishes after
  // the user typed again must not clear the dirty flag for those newer edits.
  const docRevisionRef = useRef(0);

  const metaIsDirty = useCallback(
    (candidate: {
      subject: string;
      className: string;
      period: string;
      room: string;
      topic: string;
      notes: string;
      plannedFor: string | null;
    }) =>
      candidate.subject !== lastSavedMetaRef.current.subject ||
      candidate.className !== lastSavedMetaRef.current.className ||
      candidate.period !== lastSavedMetaRef.current.period ||
      candidate.room !== lastSavedMetaRef.current.room ||
      candidate.topic !== lastSavedMetaRef.current.topic ||
      candidate.notes !== lastSavedMetaRef.current.notes ||
      candidate.plannedFor !== lastSavedMetaRef.current.plannedFor,
    [],
  );

  const editor = useEditor({
    extensions: [
      // TextStyle must be declared first so it renders OUTSIDE other marks
      // (e.g. <span style="--tp-underline:�"><u>�</u></span>). The underline
      // then picks up the colour via CSS variable; otherwise text-decoration
      // would always be painted with the text colour only.
      TextStyle,
      UnderlineExtension,
      StarterKit.configure({
        // The app registers its own configured Link below (StarterKit's
        // default navigates on click, which would hijack the webview).
        link: false,
        // Registered explicitly above so the mark nests inside TextStyle.
        underline: false,
      }),
      FontFamily.configure({
        types: ["textStyle"],
      }),
      Color.configure({
        types: ["textStyle"],
      }),
      Highlight.configure({
        multicolor: true,
      }),
      FontSize,
      UnderlineColor,
      Placeholder.configure({
        placeholder: t("editor.placeholder"),
      }),
      Table.configure({
        resizable: true,
      }),
      TableRow,
      TableHeader,
      TableCell,
      MaterialLink,
      WordStyleTextAlign.configure({
        types: ["heading", "paragraph"],
      }),
      TaskList,
      TaskItem.configure({
        nested: true,
      }),
      AppLink.configure({
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        HTMLAttributes: {
          rel: "noopener noreferrer nofollow",
        },
      }),
      Subscript,
      Superscript,
    ],
    content: activeFileContent?.content || { type: "doc", content: [{ type: "paragraph" }] },
    editorProps: {
      // Mod+Shift+V inserts the clipboard as plain text (paragraphs),
      // stripping any formatting when pasting from Word/websites.
      handlePaste: (_view, event) => {
        if (!plainPasteRef.current) {
          return false;
        }
        plainPasteRef.current = false;

        const text = event.clipboardData?.getData("text/plain") ?? "";
        const current = editorRef.current;
        if (!current || !text.trim()) {
          return false;
        }

        snapSelectionInsideTextblock(current);

        const lines = text.replace(/\r\n?/g, "\n").split("\n");
        if (lines.length > 1 && lines[lines.length - 1] === "") {
          lines.pop();
        }

        // Single line pastes inline at the cursor; only multi-line content
        // becomes new paragraphs.
        if (lines.length <= 1) {
          current.chain().focus().insertContent({ type: "text", text: lines[0] ?? "" }).run();
          return true;
        }

        const blocks = lines.map((line) =>
          line
            ? { type: "paragraph", content: [{ type: "text", text: line }] }
            : { type: "paragraph" },
        );

        current.chain().focus().insertContent(blocks).run();
        return true;
      },
    },
  });

  // Track Mod+Shift+V so the next paste event is treated as plain text.
  useEffect(() => {
    const markPlainPaste = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "v"
      ) {
        plainPasteRef.current = true;
        window.setTimeout(() => {
          plainPasteRef.current = false;
        }, 1500);
      }
    };
    window.addEventListener("keydown", markPlainPaste, true);
    return () => window.removeEventListener("keydown", markPlainPaste, true);
  }, []);

  useEffect(() => {
    if (!editor) {
      return;
    }

    editorRef.current = editor;
  }, [editor]);

  // -- Shared autosave snapshot helper --
  // The snapshot must be byte-identical across the debounced autosave and the
  // switch/unmount flush, so both go through this builder.
  const buildAutosavePayload = useCallback(() => {
    const currentEditor = editorRef.current;
    let json: JSONContent | null = null;
    if (currentEditor && !currentEditor.isDestroyed) {
      try {
        json = currentEditor.getJSON();
      } catch {
        json = null;
      }
    }
    if (!json) {
      json = latestDocJsonRef.current;
    }
    if (!json) {
      return null;
    }

    const inputs = autosaveInputsRef.current;
    const parsedPlannedFor = parseEuropeanDateToIso(inputs.plannedForInput);
    // An unparseable date must not block saving: the document keeps its
    // previous plannedFor and everything else is saved as usual.
    const effectivePlannedFor =
      parsedPlannedFor !== undefined ? parsedPlannedFor : inputs.lastKnownPlannedFor;
    const snapshot = JSON.stringify({
      content: json,
      subject: inputs.subject,
      className: inputs.className,
      period: inputs.period,
      room: inputs.room,
      topic: inputs.topic,
      plannedFor: effectivePlannedFor ?? null,
      notes: inputs.lessonNotes,
    });
    const metadataPatch: Partial<LessonMetadata> = {
      subject: inputs.subject,
      className: inputs.className,
      period: inputs.period,
      room: inputs.room,
      topic: inputs.topic,
    };
    if (parsedPlannedFor !== undefined) {
      metadataPatch.plannedFor = parsedPlannedFor;
    }

    return { json, snapshot, metadataPatch, inputs };
  }, []);

  // Debounced autosave. The timer lives in a ref so editor updates do not
  // need to re-render this component to re-arm it.
  const clearAutosaveTimer = useCallback(() => {
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    if (maxAutosaveTimerRef.current !== null) {
      window.clearTimeout(maxAutosaveTimerRef.current);
      maxAutosaveTimerRef.current = null;
    }
  }, []);

  const runAutosave = useCallback(async () => {
    if (maxAutosaveTimerRef.current !== null) {
      window.clearTimeout(maxAutosaveTimerRef.current);
      maxAutosaveTimerRef.current = null;
    }
    if (!editorRef.current || editorRef.current.isDestroyed || !autosavePathRef.current) {
      return;
    }

    const inputs = autosaveInputsRef.current;
    const parsedPlannedFor = parseEuropeanDateToIso(inputs.plannedForInput);
    const effectivePlannedFor =
      parsedPlannedFor !== undefined ? parsedPlannedFor : inputs.lastKnownPlannedFor;

    // Nothing changed since the last save � never touch the disk.
    if (
      !docDirtyRef.current &&
      !metaIsDirty({
        subject: inputs.subject,
        className: inputs.className,
        period: inputs.period,
        room: inputs.room,
        topic: inputs.topic,
        notes: inputs.lessonNotes,
        plannedFor: effectivePlannedFor ?? null,
      })
    ) {
      return;
    }

    const payload = buildAutosavePayload();
    if (!payload || payload.snapshot === lastSavedSnapshotRef.current) {
      docDirtyRef.current = false;
      setDocumentSaveState("saved");
      return;
    }

    const revisionAtStart = docRevisionRef.current;
    setDocumentSaveState("saving");
    const ok = await saveActiveLesson(payload.json, payload.metadataPatch, payload.inputs.lessonNotes);
    if (ok) {
      lastSavedSnapshotRef.current = payload.snapshot;
      lastSavedMetaRef.current = {
        subject: inputs.subject,
        className: inputs.className,
        period: inputs.period,
        room: inputs.room,
        topic: inputs.topic,
        notes: inputs.lessonNotes,
        plannedFor: effectivePlannedFor ?? null,
      };

      if (docRevisionRef.current === revisionAtStart) {
        docDirtyRef.current = false;
        setDocumentSaveState("saved");
      } else {
        // Edits arrived while the save was in flight. Keep them dirty and
        // schedule another pass instead of marking the newer text as saved.
        setDocumentSaveState("dirty");
        if (autosaveTimerRef.current !== null) {
          window.clearTimeout(autosaveTimerRef.current);
        }
        autosaveTimerRef.current = window.setTimeout(() => {
          autosaveTimerRef.current = null;
          void runAutosave();
        }, 600);
      }
    } else {
      setDocumentSaveState("error");
    }
  }, [buildAutosavePayload, metaIsDirty, saveActiveLesson, setDocumentSaveState]);

  const scheduleAutosave = useCallback(() => {
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    autosaveTimerRef.current = window.setTimeout(() => {
      autosaveTimerRef.current = null;
      void runAutosave();
    }, 1800);

    if (maxAutosaveTimerRef.current === null) {
      maxAutosaveTimerRef.current = window.setTimeout(() => {
        maxAutosaveTimerRef.current = null;
        void runAutosave();
      }, MAX_AUTOSAVE_INTERVAL_MS);
    }
  }, [runAutosave]);

  // Flush pending edits for the lesson the editor currently holds. Runs when
  // the active lesson changes, the editor unmounts, or the window is closing
  // (via the close-flush registry) � effect cleanup executes BEFORE the
  // incoming lesson's content is loaded, so the editor still shows the
  // outgoing document here. Returns the write promise so the close flow can
  // await the flush before destroying the window.
  const flushPendingAutosave = useCallback((): Promise<boolean> => {
    clearAutosaveTimer();

    const storeState = useAppStore.getState();
    const storeDocId = storeState.activeFileContent?.id ?? storeState.activeFilePath;
    // After a same-document auto-rename, the store's activeFilePath updates
    // immediately while autosavePathRef may still reflect the previous render.
    const outgoingPath =
      storeState.activeFilePath &&
      autosaveDocIdRef.current !== null &&
      autosaveDocIdRef.current === storeDocId
        ? storeState.activeFilePath
        : autosavePathRef.current;
    if (!outgoingPath) {
      return Promise.resolve(true);
    }

    const inputs = autosaveInputsRef.current;
    const parsedPlannedFor = parseEuropeanDateToIso(inputs.plannedForInput);
    const effectivePlannedFor =
      parsedPlannedFor !== undefined ? parsedPlannedFor : inputs.lastKnownPlannedFor;

    // Nothing changed since the last save � nothing to flush.
    if (
      !docDirtyRef.current &&
      !metaIsDirty({
        subject: inputs.subject,
        className: inputs.className,
        period: inputs.period,
        room: inputs.room,
        topic: inputs.topic,
        notes: inputs.lessonNotes,
        plannedFor: effectivePlannedFor ?? null,
      })
    ) {
      return Promise.resolve(true);
    }

    const payload = buildAutosavePayload();
    if (!payload || payload.snapshot === lastSavedSnapshotRef.current) {
      return Promise.resolve(true);
    }

    const baseMetadata = inputs.baseMetadata ?? {
      subject: "",
      createdAt: new Date().toISOString(),
      plannedFor: null,
    };
    const lessonData: LessonData = {
      version: 1,
      id: inputs.documentId,
      metadata: {
        ...baseMetadata,
        subject: inputs.subject,
        className: inputs.className,
        period: inputs.period,
        room: inputs.room,
        topic: inputs.topic,
        ...(payload.metadataPatch.plannedFor !== undefined
          ? { plannedFor: payload.metadataPatch.plannedFor }
          : {}),
      },
      notes: inputs.lessonNotes,
      content: payload.json,
    };

    // `silent`: a blocking alert() during app close could stall the flush and
    // trip the Rust-side force-close timer.
    const revisionAtStart = docRevisionRef.current;
    setDocumentSaveState("saving");
    return saveLessonAtPath(outgoingPath, lessonData, { silent: true }).then((ok) => {
      if (!ok) {
        setDocumentSaveState("error");
        return false;
      }
      // saveLessonAtPath echoes activeFileContent into the store before this
      // promise resolves, which makes the baseline-sync effect skip while the
      // dirty flag is still set. Update both baselines here so metaIsDirty()
      // does not remain true after an in-place flush.
      lastSavedSnapshotRef.current = payload.snapshot;
      lastSavedMetaRef.current = {
        subject: inputs.subject,
        className: inputs.className,
        period: inputs.period,
        room: inputs.room,
        topic: inputs.topic,
        notes: inputs.lessonNotes,
        plannedFor: effectivePlannedFor ?? null,
      };
      if (docRevisionRef.current !== revisionAtStart) {
        // The flush did not cover the newest keystrokes. Keep the document
        // dirty and let the caller decide whether to abort the switch/close.
        setDocumentSaveState("dirty");
        if (autosaveTimerRef.current !== null) {
          window.clearTimeout(autosaveTimerRef.current);
        }
        autosaveTimerRef.current = window.setTimeout(() => {
          autosaveTimerRef.current = null;
          void runAutosave();
        }, 600);
        return false;
      }
      docDirtyRef.current = false;
      setDocumentSaveState("saved");
      return true;
    });
  }, [
    buildAutosavePayload,
    clearAutosaveTimer,
    metaIsDirty,
    saveLessonAtPath,
    setDocumentSaveState,
    runAutosave,
  ]);

  // Register the flush for the window-close flow (App.tsx runs the registry
  // before confirming the close). Effect re-runs when the flush identity
  // changes; the registry swap is cheap and idempotent.
  useEffect(() => {
    return registerCloseFlusher(() => flushPendingAutosave());
  }, [flushPendingAutosave]);

  const activeFileContentRef = useRef(activeFileContent);
  activeFileContentRef.current = activeFileContent;
  const languageRef = useRef(language);
  languageRef.current = language;

  // Deps intentionally exclude activeFileContent (matches the original
  // behavior): a save or a re-open of the already-active lesson replaces the
  // store object under the same path, and syncing then would revert unsaved
  // editor edits. The ref reads the latest activeFileContent on genuine path
  // changes, which always update together. Language is excluded too: switching
  // UI language must only reformat the planned-date input, never reload the
  // body from the last saved snapshot.
  useEffect(() => {
    const incomingLesson = activeFileContentRef.current;
    if (!editor || !incomingLesson) {
      return;
    }

    // Rebind the per-lesson autosave bookkeeping only when the lesson actually
    // changes � a save updates activeFileContent under the same path, and
    // resetting then would drop a freshly armed autosave timer.
    if (autosavePathRef.current !== activeFilePath) {
      const nextDocId = incomingLesson.id ?? activeFilePath;
      const previousPath = autosavePathRef.current;
      const sameDocument =
        autosaveDocIdRef.current !== null &&
        autosaveDocIdRef.current === nextDocId &&
        previousPath !== null &&
        activeFilePath !== null &&
        lessonIdentityRegistry.wasRenamed(previousPath, activeFilePath);

      autosavePathRef.current = activeFilePath;
      autosaveDocIdRef.current = nextDocId;

      if (!sameDocument) {
        // Genuine document switch (including a different file that merely
        // shares the same lesson id): the incoming document starts clean and
        // its metadata inputs must be reset from the incoming lesson.
        latestDocJsonRef.current = null;
        docDirtyRef.current = false;
        docRevisionRef.current = 0;
        setDocumentSaveState("saved");
        clearAutosaveTimer();
        setSubject(incomingLesson.metadata.subject || "");
        setClassName(incomingLesson.metadata.className || "");
        setPeriod(incomingLesson.metadata.period || "");
        setRoom(incomingLesson.metadata.room || "");
        setTopic(incomingLesson.metadata.topic || "");
        setLessonNotes(incomingLesson.notes || "");
        setPlannedForInput(
          formatIsoToEuropeanDate(
            incomingLesson.metadata.plannedFor,
            languageRef.current === "de" ? "." : "/",
          ),
        );
      } else {
        // A save-driven rename keeps the dirty/revision state intact: edits
        // made while the rename was in flight must not be marked as saved.
        // A rename only changes the save target. The echoed disk snapshot may
        // already be older than the editor's text, so never reload it here.
        return;
      }
    }

    try {
      const current = JSON.stringify(editor.getJSON());
      const incoming = JSON.stringify(incomingLesson.content);
      if (current === incoming) {
        return;
      }
    } catch {
      // Ignore comparison errors and force content sync below.
    }

    editor.commands.setContent(incomingLesson.content, { emitUpdate: false });
  }, [
    editor,
    activeFilePath,
    clearAutosaveTimer,
    setDocumentSaveState,
    setSubject,
    setClassName,
    setPeriod,
    setRoom,
    setTopic,
    setLessonNotes,
    setPlannedForInput,
  ]);

  // Flush the outgoing lesson's pending edits on unmount (document switches
  // remount via MainContent's document key; save-driven renames stay mounted).
  useEffect(() => {
    return () => {
      flushPendingAutosave();
    };
  }, [editor, flushPendingAutosave]);

  useEffect(() => {
    if (!editor) {
      return;
    }

    const handleContentUpdate = () => {
      docDirtyRef.current = true;
      docRevisionRef.current += 1;
      setDocumentSaveState("dirty");
      try {
        latestDocJsonRef.current = editor.getJSON();
      } catch {
        // Keep the previous capture if serialization fails.
      }
      scheduleAutosave();
    };

    editor.on("update", handleContentUpdate);

    return () => {
      editor.off("update", handleContentUpdate);
    };
  }, [editor, scheduleAutosave, setDocumentSaveState]);

  // Metadata edits (class/period/room/topic/subject/date/notes fields) also arm
  // the autosave. This effect is declared before the store-sync effects so a
  // metadata change batched with a save echo marks the document dirty before
  // either sync effect can restore the older store value.
  useEffect(() => {
    if (!editor || !activeFilePath) {
      return;
    }

    const parsedPlannedFor = parseEuropeanDateToIso(plannedForInput);
    const effectivePlannedFor =
      parsedPlannedFor !== undefined
        ? parsedPlannedFor
        : (autosaveInputsRef.current.lastKnownPlannedFor ?? null);
    if (
      metaIsDirty({
        subject,
        className,
        period,
        room,
        topic,
        notes: lessonNotes,
        plannedFor: effectivePlannedFor,
      })
    ) {
      docDirtyRef.current = true;
      docRevisionRef.current += 1;
      setDocumentSaveState("dirty");
    }

    scheduleAutosave();
    return clearAutosaveTimer;
  }, [
    editor,
    activeFilePath,
    className,
    period,
    room,
    topic,
    subject,
    plannedForInput,
    lessonNotes,
    scheduleAutosave,
    clearAutosaveTimer,
    metaIsDirty,
    setDocumentSaveState,
  ]);

  useEffect(() => {
    if (!editor || !activeFilePath || !activeFileContent) {
      return;
    }

    // The editor may hold unsaved edits even though the store replaced the
    // content object (re-opening the already-active lesson re-parses the
    // file). Resetting the save baseline then would make the pending
    // autosave believe the edits were saved � keep it until they persist.
    if (docDirtyRef.current) {
      return;
    }

    lastSavedSnapshotRef.current = JSON.stringify({
      content: activeFileContent.content,
      subject: activeFileContent.metadata.subject || "",
      className: activeFileContent.metadata.className || "",
      period: activeFileContent.metadata.period || "",
      room: activeFileContent.metadata.room || "",
      topic: activeFileContent.metadata.topic || "",
      plannedFor: activeFileContent.metadata.plannedFor || null,
      notes: activeFileContent.notes || "",
    });
    lastSavedMetaRef.current = {
      subject: activeFileContent.metadata.subject || "",
      className: activeFileContent.metadata.className || "",
      period: activeFileContent.metadata.period || "",
      room: activeFileContent.metadata.room || "",
      topic: activeFileContent.metadata.topic || "",
      plannedFor: activeFileContent.metadata.plannedFor || null,
      notes: activeFileContent.notes || "",
    };
    docDirtyRef.current = false;
    setDocumentSaveState("saved");
  }, [editor, activeFilePath, activeFileContent, setDocumentSaveState]);

  // Keep a clean editor in sync when the same active path is reloaded with
  // externally changed content (re-opening the active lesson, backup restore,
  // sync). Never overwrite unsaved edits: docDirtyRef guards that case.
  useEffect(() => {
    if (!editor || !activeFilePath || !activeFileContent) return;
    if (docDirtyRef.current) return;
    if (latestDocJsonRef.current !== activeFileContent.content) {
      try {
        const current = JSON.stringify(editor.getJSON());
        const incoming = JSON.stringify(activeFileContent.content);
        if (current !== incoming) {
          editor.commands.setContent(activeFileContent.content, { emitUpdate: false });
          latestDocJsonRef.current = activeFileContent.content;
        }
      } catch {
        // Ignore comparison/serialization errors; the baseline effect still runs.
      }
    }
    setSubject(activeFileContent.metadata.subject || "");
    setClassName(activeFileContent.metadata.className || "");
    setPeriod(activeFileContent.metadata.period || "");
    setRoom(activeFileContent.metadata.room || "");
    setTopic(activeFileContent.metadata.topic || "");
    setLessonNotes(activeFileContent.notes || "");
    setPlannedForInput(
      formatIsoToEuropeanDate(
        activeFileContent.metadata.plannedFor,
        languageRef.current === "de" ? "." : "/",
      ),
    );
  }, [
    editor,
    activeFilePath,
    activeFileContent,
    setSubject,
    setClassName,
    setPeriod,
    setRoom,
    setTopic,
    setLessonNotes,
    setPlannedForInput,
  ]);

  // Language switches only change the displayed date separator. Re-format a
  // valid current input in place so pending metadata edits and body content
  // are never reloaded from the last saved store snapshot.
  const previousLanguageRef = useRef(language);
  const plannedForInputRef = useRef(plannedForInput);
  plannedForInputRef.current = plannedForInput;
  useEffect(() => {
    if (previousLanguageRef.current === language) {
      return;
    }
    previousLanguageRef.current = language;
    const parsedPlannedFor = parseEuropeanDateToIso(plannedForInputRef.current);
    if (typeof parsedPlannedFor === "string") {
      setPlannedForInput(
        formatIsoToEuropeanDate(
          parsedPlannedFor,
          language === "de" ? "." : "/",
        ),
      );
    }
  }, [language, setPlannedForInput]);

  const insertLessonTable = () => {
    if (!editor) return;

    // Column widths: Time (80px), Phase (120px), LTA (350px), Social (140px), Media (150px)
    const colWidths = [80, 120, 350, 140, 150];
    const bodyRowCount = Math.max(1, Math.min(12, Math.round(defaultLessonTableBodyRows || 4)));

    const bodyRows = Array.from({ length: bodyRowCount }, () => ({
      type: "tableRow",
      content: colWidths.map((width) => ({
        type: "tableCell",
        attrs: { colwidth: [width] },
        content: [{ type: "paragraph" }],
      })),
    }));

    const tableContent: JSONContent = {
      type: "table",
      content: [
        {
          type: "tableRow",
          content: [
            { type: "tableHeader", attrs: { colwidth: [colWidths[0]] }, content: [{ type: "paragraph", content: [{ type: "text", text: t("editor.table.time") }] }] },
            { type: "tableHeader", attrs: { colwidth: [colWidths[1]] }, content: [{ type: "paragraph", content: [{ type: "text", text: t("editor.table.phase") }] }] },
            { type: "tableHeader", attrs: { colwidth: [colWidths[2]] }, content: [{ type: "paragraph", content: [{ type: "text", text: t("editor.table.lta") }] }] },
            { type: "tableHeader", attrs: { colwidth: [colWidths[3]] }, content: [{ type: "paragraph", content: [{ type: "text", text: t("editor.table.socialForm") }] }] },
            { type: "tableHeader", attrs: { colwidth: [colWidths[4]] }, content: [{ type: "paragraph", content: [{ type: "text", text: t("editor.table.media") }] }] },
          ],
        },
        ...bodyRows,
      ],
    };

    // Inserting a table while the cursor is inside a table cell would nest it
    // in that cell and blow up the sheet layout, so append it after the table.
    const afterTablePos = resolveAfterTableInsertPos(editor.state);
    if (afterTablePos !== null) {
      editor.chain().focus().insertContentAt(afterTablePos, tableContent).run();
      return;
    }

    editor.chain().focus().insertContent(tableContent).run();
  };

  const insertCustomTable = () => {
    if (!editor) return;
    setCustomTableDialog({ rows: 4, cols: 4, withHeaderRow: true });
  };

  const confirmInsertCustomTable = () => {
    if (!editor || !customTableDialog) return;
    const { rows, cols, withHeaderRow } = customTableDialog;
    const afterTablePos = resolveAfterTableInsertPos(editor.state);
    if (afterTablePos !== null) {
      // Append a sibling table rather than nesting inside the active cell.
      editor
        .chain()
        .focus()
        .insertContentAt(
          afterTablePos,
          buildCustomTableContent(rows, cols, withHeaderRow),
        )
        .run();
    } else {
      editor
        .chain()
        .focus()
        .insertTable({ rows, cols, withHeaderRow })
        .run();
    }
    setCustomTableDialog(null);
  };


  const handleEditorContextMenu = useCallback(
    (event: React.MouseEvent) => {
      if (!editor) {
        return;
      }

      const target = event.target as HTMLElement | null;
      // Allow material links to handle their own context menu
      const isMaterialLinkTarget = !!target && !!target.closest("material-link");
      if (isMaterialLinkTarget) {
        return;
      }
      const isTableTarget = !!target && !!target.closest("table");
      const { from, to, empty } = editor.state.selection;
      const selectedText = editor.state.doc.textBetween(from, to, "\n", " ").trim();
      const aiSelection = !empty && selectedText
        ? {
            from,
            to,
            selectedText,
          }
        : null;

      event.preventDefault();
      event.stopPropagation();


      // With no text selection, anchor to the clicked position so table
      // commands / inserted blocks land where the user right-clicked.
      if (!aiSelection) {
        const pos = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (pos?.pos !== undefined) {
          editor.chain().focus().setTextSelection(pos.pos).run();
          snapSelectionInsideTextblock(editor);
        }
      }

      const showTableActions = isTableTarget;
      const showFormatActions = !!aiSelection;
      const showInsertActions = !isTableTarget && !aiSelection;

      const { x, y } = clampContextMenuPosition(event.clientX + 6, event.clientY + 6, {
        estimatedWidth: 240,
        estimatedHeight: showTableActions ? 760 : showFormatActions ? 480 : 220,
      });

      setTableContextMenu({
        x,
        y,
        showTableActions,
        showFormatActions,
        showInsertActions,
        aiSelection,
      });
    },
    [editor],
  );

  const handleSave = useCallback(async () => {
    if (!editor) return;

    const parsedPlannedFor = parseEuropeanDateToIso(plannedForInput);
    if (parsedPlannedFor === undefined) {
      alertT("editor.errors.invalidDate");
      return;
    }

    // Cancel armed autosave timers so a manual save cannot race a queued
    // autosave of the same snapshot (double write / double .bak rotation).
    clearAutosaveTimer();
    const json = editor.getJSON();
    const revisionAtStart = docRevisionRef.current;
    setDocumentSaveState("saving");
    const metadataPatch = {
      subject,
      className,
      period,
      room,
      topic,
      plannedFor: parsedPlannedFor,
    };
    const ok = await saveActiveLesson(json, metadataPatch, lessonNotes);
    if (ok) {
      lastSavedSnapshotRef.current = JSON.stringify({
        content: json,
        subject,
        className,
        period,
        room,
        topic,
        plannedFor: parsedPlannedFor,
        notes: lessonNotes,
      });
      lastSavedMetaRef.current = {
        subject,
        className,
        period,
        room,
        topic,
        plannedFor: parsedPlannedFor,
        notes: lessonNotes,
      };
      if (docRevisionRef.current === revisionAtStart) {
        docDirtyRef.current = false;
        setDocumentSaveState("saved");
      } else {
        setDocumentSaveState("dirty");
      }
    } else {
      setDocumentSaveState("error");
    }
  }, [
    editor,
    plannedForInput,
    saveActiveLesson,
    clearAutosaveTimer,
    className,
    period,
    room,
    topic,
    subject,
    lessonNotes,
    setDocumentSaveState,
  ]);

  useEffect(() => {
    const onSaveShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) {
        return;
      }

      const isSaveKey = event.code === "KeyS";
      const isModifierPressed = event.metaKey || event.ctrlKey;
      const hasUnsupportedModifier = event.altKey;
      if (!isSaveKey || !isModifierPressed || hasUnsupportedModifier) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      if (event.repeat) {
        return;
      }

      void handleSave();
    };

    window.addEventListener("keydown", onSaveShortcut);

    return () => {
      window.removeEventListener("keydown", onSaveShortcut);
    };
  }, [handleSave]);

  const {
    isAiBusy,
    modelSupportsThinking,
    expandedThinking,
    setExpandedThinking,
    chatInput,
    setChatInput,
    isChatBusy,
    chatMessages,
    setChatMessages,
    stopAiStreaming,
    effectiveChatModelName,
    selectDb,
    selectLoreScope,
    insertCitationAsMaterial,
    openCitationFile,
    loreStatus,
    loreBooks,
    runAiSelectionAction,
    handleSubmitChat,
  } = useEditorAiChat({
    editor,
    vaultPath,
    activeFilePath,
    activeFileContent,
    chatOpen,
    draftDialogOpen,
    aiEnabled,
    aiV3ChatModelId,
    aiV3RewriteModelId,
    aiV3ContextSize,
    aiPersistChats,
    aiChatHistoryLimit,
    aiTemperature,
    aiSystemPrompt,
    aiThinkingEnabled,
    aiTranslateTargetLanguage,
    aiRagRerankEnabled,
    loreBridgeEnabled,
    loreBridgeVaultDir,
    loreBridgeBinaryPath,
    loreBridgeHybrid,
    loreBridgeIncludeSolutions,
    activeChatSource,
    activeChatDb,
    activeChatGrade,
    activeChatTopic,
    activeChatFile,
    activeLoreBook,
    activeLoreSubject,
    activeLoreKind,
    topic,
    className,
    period,
    room,
    subject,
    plannedForInput,
    setAiStatusMessage,
    setSubjectDatabases,
    setActiveChatSource,
    setActiveChatDb,
    setActiveChatGrade,
    setActiveChatTopic,
    setActiveChatFile,
    setActiveLoreBook,
    setActiveLoreSubject,
    setActiveLoreKind,
    setChatContextBudget,
    logDebug,
  });

  const chatModelBadge = effectiveChatModelName
    ? effectiveChatModelName.replace(/\s*\([^)]*\)\s*$/, "")
    : null;

  const {
    methodBankItems,
    methodBankLoading,
    methodBankError,
    slashMenu,
    setSlashMenu,
    slashSuggestions,
    insertMethodFromSlash,
    handleInsertMethod,
    handleEditorDragOver,
    handleEditorDrop,
  } = useEditorMethodAndDrop({
    editor,
    editorSurfaceRef,
    language,
    draggedMaterial,
    setDraggedMaterial,
    pendingMaterialDrop,
    setPendingMaterialDrop,
    logDebug,
  });

  const layerStateRef = useRef({
    tableContextMenu,
    slashMenu,
    plannedCalendarOpen,
    subjectDropdownOpen,
    sidePanelOpen: chatOpen || notesOpen || methodBankOpen,
  });
  layerStateRef.current = {
    tableContextMenu,
    slashMenu,
    plannedCalendarOpen,
    subjectDropdownOpen,
    sidePanelOpen: chatOpen || notesOpen || methodBankOpen,
  };

  useEffect(() => {
    const closeOnMouseDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest?.("[data-editor-context-menu]")) {
        setTableContextMenu(null);
      }
      if (!target?.closest?.("[data-slash-menu]")) {
        setSlashMenu(null);
      }
    };

    const closeOnScroll = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest?.("[data-editor-context-menu]")) {
        setTableContextMenu(null);
      }
      if (!target?.closest?.("[data-slash-menu]")) {
        setSlashMenu(null);
      }
    };

    const closeOnResize = () => {
      setTableContextMenu(null);
      setSlashMenu(null);
    };

    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) {
        return;
      }
      const state = layerStateRef.current;
      // Close only the highest-priority open layer per Escape press.
      if (state.tableContextMenu) {
        event.preventDefault();
        setTableContextMenu(null);
      } else if (state.slashMenu) {
        event.preventDefault();
        setSlashMenu(null);
      } else if (state.plannedCalendarOpen) {
        event.preventDefault();
        setPlannedCalendarOpen(false);
      } else if (state.subjectDropdownOpen) {
        event.preventDefault();
        setSubjectDropdownOpen(false);
      } else if (state.sidePanelOpen) {
        event.preventDefault();
        closeEditorSidePanels();
      }
    };

    window.addEventListener("mousedown", closeOnMouseDown);
    window.addEventListener("scroll", closeOnScroll, true);
    window.addEventListener("resize", closeOnResize);
    // Bubble phase: modal dialogs and nested menus register capture-phase
    // Escape handlers that stop propagation, so Escape inside them never
    // closes lower layers.
    window.addEventListener("keydown", onEscape);

    return () => {
      window.removeEventListener("mousedown", closeOnMouseDown);
      window.removeEventListener("scroll", closeOnScroll, true);
      window.removeEventListener("resize", closeOnResize);
      window.removeEventListener("keydown", onEscape);
    };
  }, [closeEditorSidePanels, setSlashMenu]);

  // Subject color drives both the on-screen picker and the exported subject dot.
  const normalizedSubjectName = subject.trim().toLowerCase();
  const selectedSubjectConfig = normalizedSubjectName
    ? subjects.find((entry) => entry.name.trim().toLowerCase() === normalizedSubjectName)
    : undefined;
  const selectedSubjectColor = selectedSubjectConfig
    ? normalizeColorForPicker(selectedSubjectConfig.color, "#9ca3af")
    : null;

  const {
    isPdfBusy,
    pdfPreviewUrl,
    closePdfPreview,
    previewPdf,
    printPdf,
    exportPdf,
  } = useLessonPdf({
    vaultPath,
    subject,
    className,
    period,
    room,
    topic,
    plannedForInput,
    selectedSubjectColor,
    closeTransientUi: () => {
      setTableContextMenu(null);
      setPlannedCalendarOpen(false);
      setSubjectDropdownOpen(false);
    },
  });

  // Bridge: expose Editor actions + panel toggles to TopBar.
  // Keep callable handlers in refs so TopBar actions always execute latest logic
  // without forcing a render loop from function identity changes.
  const saveRef = useRef<() => void>(() => {});
  const previewRef = useRef<() => void>(() => {});
  const printRef = useRef<() => void>(() => {});
  const exportRef = useRef<() => void>(() => {});
  const insertTableRef = useRef<() => void>(() => {});
  const toggleChatRef = useRef<() => void>(() => {});
  const toggleNotesRef = useRef<() => void>(() => {});
  const toggleMethodBankRef = useRef<() => void>(() => {});

  saveRef.current = () => {
    void handleSave();
  };
  previewRef.current = () => {
    void previewPdf();
  };
  printRef.current = () => {
    void printPdf();
  };
  exportRef.current = () => {
    void exportPdf();
  };
  insertTableRef.current = insertLessonTable;
  toggleChatRef.current = toggleChatPanel;
  toggleNotesRef.current = toggleNotesPanel;
  toggleMethodBankRef.current = toggleMethodBankPanel;

  useEffect(() => {
    setEditorActions({
      save: () => saveRef.current(),
      preview: () => previewRef.current(),
      print: () => printRef.current(),
      export: () => exportRef.current(),
      insertTable: () => insertTableRef.current(),
      toggleChat: () => toggleChatRef.current(),
      toggleNotes: () => toggleNotesRef.current(),
      toggleMethodBank: () => toggleMethodBankRef.current(),
      chatOpen,
      notesOpen,
      methodBankOpen,
      isPdfBusy,
      aiEnabled,
    });
    return () => setEditorActions(null);
  }, [setEditorActions, chatOpen, notesOpen, methodBankOpen, isPdfBusy, aiEnabled]);

  const tableActionsEnabled = editor
    ? {
        addRowBefore: editor.can().addRowBefore(),
        addRowAfter: editor.can().addRowAfter(),
        addColumnBefore: editor.can().addColumnBefore(),
        addColumnAfter: editor.can().addColumnAfter(),
        deleteRow: editor.can().deleteRow(),
        deleteColumn: editor.can().deleteColumn(),
        deleteTable: editor.can().deleteTable(),
        mergeCells: editor.can().mergeCells(),
        splitCell: editor.can().splitCell(),
        toggleHeaderRow: editor.can().toggleHeaderRow(),
        toggleHeaderColumn: editor.can().toggleHeaderColumn(),
      }
    : {
        addRowBefore: false,
        addRowAfter: false,
        addColumnBefore: false,
        addColumnAfter: false,
        deleteRow: false,
        deleteColumn: false,
        deleteTable: false,
        mergeCells: false,
        splitCell: false,
        toggleHeaderRow: false,
        toggleHeaderColumn: false,
      };

  return (
    <div
      className="tp-editor-page flex flex-row w-full h-full min-h-0 print:block"
      style={{ background: "var(--tp-bg-app)" }}
    >
      {/* Left: scrollable paper area with zoom wrapper */}
      <div
        ref={paperScrollRef}
        className="tp-paper-scroll flex-1 min-w-0 print:p-0 print:overflow-visible"
      >
        <div className="tp-paper-zoom" style={{ zoom: effectiveZoom }}>
      <div
        id="lesson-plan-container"
        className="tp-editor-surface rounded-[14px] shadow-[0_14px_44px_rgba(0,0,0,0.42)] flex flex-col mx-auto print:bg-white print:border-none print:shadow-none print:min-h-0 print:max-w-none"
        style={{
          background: "var(--tp-paper-bg)",
          border: "1px solid var(--tp-paper-line-soft)",
        }}
      >
        <div id="lesson-plan-export-content" className="flex-1 lesson-export-surface">
          <LessonMetadataBar
            language={language}
            className={className}
            setClassName={setClassName}
            period={period}
            setPeriod={setPeriod}
            room={room}
            setRoom={setRoom}
            subject={subject}
            setSubject={setSubject}
            topic={topic}
            setTopic={setTopic}
            plannedForInput={plannedForInput}
            setPlannedForInput={setPlannedForInput}
            plannedCalendarMonth={plannedCalendarMonth}
            setPlannedCalendarMonth={setPlannedCalendarMonth}
            plannedCalendarOpen={plannedCalendarOpen}
            setPlannedCalendarOpen={setPlannedCalendarOpen}
            subjectDropdownOpen={subjectDropdownOpen}
            setSubjectDropdownOpen={setSubjectDropdownOpen}
            subjects={subjects}
            selectedSubjectConfig={selectedSubjectConfig}
            selectedSubjectColor={selectedSubjectColor}
          />

          <div
            ref={editorSurfaceRef}
            className="px-6 pb-6 flex-1 print:p-0 lesson-export-editor overflow-x-auto relative"
            onDragOver={handleEditorDragOver}
            onDrop={handleEditorDrop}
            onContextMenu={handleEditorContextMenu}
          >
            <EditorContent editor={editor} className="h-full" />
          </div>

          {tableContextMenu && (
            <EditorContextMenu
              editor={editor}
              menu={tableContextMenu}
              onClose={() => setTableContextMenu(null)}
              aiEnabled={aiEnabled}
              aiBusy={isAiBusy}
              highlightColor={highlightColor}
              aiTranslateTargetLanguage={aiTranslateTargetLanguage}
              tableActionsEnabled={tableActionsEnabled}
              onInsertCustomTable={insertCustomTable}
              runAiSelectionAction={runAiSelectionAction}
            />
          )}
        </div>
      </div>
      </div>
      </div>

      {/* Right: vertical formatting + actions rail */}
      <MenuBar
        editor={editor}
        onInsertCustomTable={insertCustomTable}
        lastHighlightColor={highlightColor}
        lastTextColor={textColor}
        lastUnderlineColor={underlineColor}
        onHighlightColorChange={setHighlightColor}
        onTextColorChange={setTextColor}
        onUnderlineColorChange={setUnderlineColor}
      />

      {/* AI Lesson Draft Generator (opt-in) */}
      <DraftGeneratorDialog
        key={lessonDocumentKey(vaultPath, activeFileContent, activeFilePath)}
        open={draftDialogOpen}
        onClose={() => setDraftDialogOpen(false)}
        editor={editor}
        defaultTopic={topic.trim() || subject}
        defaultGrade={className}
        onInsertTitle={(title) => {
          // Keep a topic the lesson already had; the draft title is a
          // convenience for lessons that are still untitled.
          if (!topic.trim()) setTopic(title);
        }}
        aiEnabled={aiEnabled}
        vaultPath={vaultPath}
        activeDb={activeChatDb}
        activeGrade={activeChatGrade}
        activeTopic={activeChatTopic}
        activeFile={activeChatFile}
        subjectDatabases={subjectDatabases}
        methodBankItems={methodBankItems}
        modelId={aiV3ChatModelId}
        numCtx={aiV3ContextSize}
        loreEnabled={loreBridgeEnabled}
        loreVaultDir={loreBridgeVaultDir}
        loreBinaryPath={loreBridgeBinaryPath}
        loreHybrid={loreBridgeHybrid}
        loreIncludeSolutions={loreBridgeIncludeSolutions}
        activeSource={activeChatSource}
        loreBooks={loreBooks}
        loreStatus={loreStatus}
        activeLoreBook={activeLoreBook}
        activeLoreSubject={activeLoreSubject}
        activeLoreKind={activeLoreKind}
        autoScopeLabel={(() => {
          const gradeNum = parseGradeFromClassName(className);
          const gradeLabel =
            gradeNum !== null
              ? language === "de"
                ? `Kl. ${gradeNum}`
                : `Grade ${gradeNum}`
              : null;
          return [subject.trim() || null, gradeLabel]
            .filter(Boolean)
            .join(" · ");
        })()}
      />

      {/* Notes Panel - Left Side */}
      <NotesPanel
        open={notesOpen}
        notes={lessonNotes}
        onChange={setLessonNotes}
        onClose={() => setNotesOpen(false)}
      />

      <MethodBankPanel
        open={methodBankOpen}
        onClose={() => setMethodBankOpen(false)}
        loading={methodBankLoading}
        error={methodBankError}
        items={methodBankItems}
        onInsert={handleInsertMethod}
      />


      <AiChatPanel
        open={chatOpen}
        onClose={() => setChatOpen(false)}
        messages={chatMessages}
        onClearMessages={() => {
          setChatMessages([]);
          setChatContextBudget(null);
        }}
        input={chatInput}
        onInputChange={setChatInput}
        onSend={handleSubmitChat}
        busy={isChatBusy}
        modelId={chatModelBadge ?? aiV3ChatModelId ?? "Auto (v3)"}
        modelTitle={effectiveChatModelName ?? undefined}
        thinkingEnabled={aiThinkingEnabled}
        onToggleThinking={() => setAiThinkingEnabled(!aiThinkingEnabled)}
        modelSupportsThinking={modelSupportsThinking}
        expandedThinking={expandedThinking}
        onToggleThinkingMessage={(id) =>
          setExpandedThinking((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          })
        }
        subjectDatabases={subjectDatabases}
        activeDb={activeChatDb}
        activeGrade={activeChatGrade}
        activeTopic={activeChatTopic}
        activeFile={activeChatFile}
        onSelectDb={selectDb}
        loreEnabled={loreBridgeEnabled}
        activeSource={activeChatSource}
        onSelectSource={setActiveChatSource}
        loreBooks={loreBooks}
        loreStatus={loreStatus}
        activeLoreBook={activeLoreBook}
        activeLoreSubject={activeLoreSubject}
        activeLoreKind={activeLoreKind}
        onSelectLoreScope={selectLoreScope}
        autoScopeLabel={(() => {
          const gradeNum = parseGradeFromClassName(className);
          const gradeLabel =
            gradeNum !== null
              ? language === "de"
                ? `Kl. ${gradeNum}`
                : `Grade ${gradeNum}`
              : null;
          return [subject.trim() || null, gradeLabel]
            .filter(Boolean)
            .join(" · ");
        })()}
        onInsertCitationMaterial={(citation) =>
          insertCitationAsMaterial(citation, language)
        }
        onPreviewCitation={(citation) => setPreviewCitation(citation)}
        onOpenCitation={(citation) => void openCitationFile(citation)}
        streaming={isChatBusy}
        onStopStreaming={() => void stopAiStreaming()}
        onOpenDraftGenerator={() => setDraftDialogOpen(true)}
      />

      <CitationPreviewModal
        citation={previewCitation}
        vaultPath={vaultPath}
        loreVaultDir={loreBridgeVaultDir}
        onClose={() => setPreviewCitation(null)}
        onOpenExternally={(citation) => void openCitationFile(citation)}
        onInsertMaterial={(citation) => insertCitationAsMaterial(citation, language)}
      />


      <SlashMethodMenu
        slashMenu={slashMenu}
        suggestions={slashSuggestions}
        onSelect={insertMethodFromSlash}
        onHoverIndex={(index) =>
          setSlashMenu((prev) =>
            prev && prev.selectedIndex !== index
              ? { ...prev, selectedIndex: index }
              : prev,
          )
        }
      />

      <CustomTableDialog
        dialog={customTableDialog}
        onChange={setCustomTableDialog}
        onConfirm={confirmInsertCustomTable}
      />

      <LessonPdfPreviewModal
        url={pdfPreviewUrl}
        onClose={closePdfPreview}
        onPrint={printPdf}
      />

    </div>
  );
}
