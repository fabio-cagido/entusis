"use client";

import { EditorContent, Node, mergeAttributes, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TaskList } from "@tiptap/extension-task-list";
import { TaskItem } from "@tiptap/extension-task-item";
import { Placeholder } from "@tiptap/extension-placeholder";
import { Color, FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style";
import { Highlight } from "@tiptap/extension-highlight";
import { TextAlign } from "@tiptap/extension-text-align";
import { Youtube } from "@tiptap/extension-youtube";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronLeft,
  ChevronRight,
  Code,
  Copy,
  FileDown,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Loader2,
  Minus,
  Palette,
  Plus,
  Quote,
  Redo2,
  Strikethrough,
  Table2,
  Trash2,
  Underline as UnderlineIcon,
  Undo2,
  Video,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase/client";
import { useStore } from "@/lib/store";

export const PAGE_BREAK_DELIMITER = "<!-- pagebreak -->";
const ATTACHMENTS_BUCKET = "attachments";

const FONT_FAMILIES = [
  { label: "Padrão (Sans)", value: "" },
  { label: "Serifada (Georgia)", value: "Georgia, Merriweather, serif" },
  { label: "Monoespaçada (Mono)", value: "var(--font-mono), monospace" },
];

const FONT_SIZES = ["12px", "14px", "16px", "18px", "20px", "24px", "32px"];

const TEXT_COLORS = [
  { label: "Cinza", value: "#94a3b8" },
  { label: "Azul", value: "#3b82f6" },
  { label: "Roxo", value: "#8b5cf6" },
  { label: "Verde", value: "#10b981" },
  { label: "Âmbar", value: "#d97706" },
  { label: "Laranja", value: "#ea580c" },
  { label: "Vermelho", value: "#ef4444" },
  { label: "Rosa", value: "#ec4899" },
];

const HIGHLIGHT_COLORS = [
  { label: "Amarelo", value: "rgba(250, 204, 21, 0.34)" },
  { label: "Azul", value: "rgba(56, 189, 248, 0.28)" },
  { label: "Verde", value: "rgba(52, 211, 153, 0.28)" },
  { label: "Roxo", value: "rgba(167, 139, 250, 0.30)" },
  { label: "Rosa", value: "rgba(244, 114, 182, 0.28)" },
  { label: "Laranja", value: "rgba(251, 146, 60, 0.30)" },
];

function normalizeYoutubeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
  const host = parsed.hostname.replace(/^www\.|^m\.|^music\./, "").toLowerCase();
  if (host === "youtu.be") {
    const id = parsed.pathname.split("/").filter(Boolean)[0];
    if (!id || !/^[\w-]+$/.test(id)) return null;
    const t = parsed.searchParams.get("t");
    return `https://www.youtube.com/watch?v=${id}${t ? `&t=${encodeURIComponent(t)}` : ""}`;
  }
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (parsed.pathname === "/watch") {
      const v = parsed.searchParams.get("v");
      return v && /^[\w-]+$/.test(v) ? parsed.toString() : null;
    }
    const segMatch = parsed.pathname.match(/^\/(?:shorts|live|embed|v)\/([\w-]+)/);
    if (segMatch?.[1]) {
      return `https://www.youtube.com/watch?v=${segMatch[1]}`;
    }
  }
  return null;
}

function extractYoutubeVideoIdFromSrc(src: string): string | null {
  try {
    const u = new URL(src, "https://www.youtube.com");
    const embedMatch = u.pathname.match(/\/embed\/([\w-]+)/);
    if (embedMatch?.[1]) return embedMatch[1];
    const v = u.searchParams.get("v");
    if (v && /^[\w-]+$/.test(v)) return v;
  } catch {
    // ignore malformed url
  }
  return null;
}

function transformHtmlForPrint(html: string): string {
  if (!html) return "<p></p>";
  const replaceIframe = (src: string) => {
    const videoId = extractYoutubeVideoIdFromSrc(src);
    const watchUrl = videoId ? `https://www.youtube.com/watch?v=${videoId}` : src;
    const safeUrl = watchUrl.replace(/"/g, "&quot;");
    return `<div class="doc-print-youtube-fallback"><span class="doc-print-yt-badge">▶ Vídeo do YouTube</span><a href="${safeUrl}">${safeUrl}</a></div>`;
  };
  return html
    .replace(
      /<div[^>]*data-youtube-video[^>]*>[\s\S]*?<iframe[^>]*src=["']([^"']+)["'][^>]*>[\s\S]*?<\/iframe>[\s\S]*?<\/div>/gi,
      (_m, src: string) => replaceIframe(src)
    )
    .replace(
      /<iframe[^>]*src=["']([^"']*youtube[^"']*)["'][^>]*>[\s\S]*?<\/iframe>/gi,
      (_m, src: string) => replaceIframe(src)
    );
}

export function splitDocumentPages(raw: string): string[] {
  if (!raw) return [""];
  const parts = raw.split(PAGE_BREAK_DELIMITER);
  return parts.length > 0 ? parts : [""];
}

export function joinDocumentPages(pages: string[]): string {
  if (!pages || pages.length === 0) return "";
  return pages.join(PAGE_BREAK_DELIMITER);
}

/** Custom TipTap Node extension for inline/block images inside document pages. */
const DocumentImage = Node.create({
  name: "image",
  group: "block",
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      src: { default: null },
      alt: { default: null },
      title: { default: null },
      class: { default: "doc-inline-image" },
    };
  },

  parseHTML() {
    return [{ tag: "img[src]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["img", mergeAttributes({ class: "doc-inline-image" }, HTMLAttributes)];
  },
});

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Falha ao ler arquivo de imagem."));
    reader.readAsDataURL(file);
  });
}

interface Props {
  itemId?: string;
  title?: string;
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  compact?: boolean;
}

export default function RichEditor({ itemId, title, value, onChange, placeholder, compact }: Props) {
  const currentUserId = useStore((s) => s.currentUserId);
  const initialPages = useMemo(() => splitDocumentPages(value), [value]);
  const [pages, setPages] = useState<string[]>(initialPages);
  const [currentPage, setCurrentPage] = useState(0);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [openPopover, setOpenPopover] = useState<"color" | "highlight" | "youtube" | null>(null);
  const [youtubeInput, setYoutubeInput] = useState("");
  const [youtubeError, setYoutubeError] = useState<string | null>(null);

  const pagesRef = useRef<string[]>(pages);
  pagesRef.current = pages;
  const currentPageRef = useRef<number>(currentPage);
  currentPageRef.current = currentPage;

  const lastEmittedFull = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<ReturnType<typeof useEditor>>(null);

  const uploadAndInsertImage = useCallback(
    async (file: File, ed: ReturnType<typeof useEditor>) => {
      if (!ed || ed.isDestroyed) return;
      setUploadingImage(true);
      try {
        let imageUrl: string | null = null;
        const sb = getSupabase();

        if (isSupabaseConfigured && sb) {
          let userId = currentUserId;
          if (!userId) {
            const { data } = await sb.auth.getUser();
            userId = data.user?.id ?? null;
          }
          if (userId) {
            const safeName =
              file.name
                .normalize("NFD")
                .replace(/[\u0300-\u036f]/g, "")
                .replace(/[^a-zA-Z0-9._-]+/g, "_")
                .replace(/^_+|_+$/g, "") || "imagem.png";
            const storagePath = `${userId}/${itemId || "doc"}/img-${Date.now()}-${safeName}`;
            const { data: upData, error: upErr } = await sb.storage
              .from(ATTACHMENTS_BUCKET)
              .upload(storagePath, file, {
                cacheControl: "3600",
                upsert: false,
                contentType: file.type || "image/png",
              });

            if (upErr) {
              console.error(
                "[ayolia] Aviso: upload de imagem no Supabase Storage falhou, usando Data URL local como fallback:",
                upErr
              );
            } else {
              const finalPath = upData?.path || storagePath;
              const { data: pubData } = sb.storage.from(ATTACHMENTS_BUCKET).getPublicUrl(finalPath);
              if (pubData?.publicUrl) {
                imageUrl = pubData.publicUrl;
              }
            }
          }
        }

        if (!imageUrl) {
          imageUrl = await fileToDataUrl(file);
        }

        ed.chain()
          .focus()
          .insertContent({
            type: "image",
            attrs: {
              src: imageUrl,
              alt: file.name || "Imagem do documento",
              class: "doc-inline-image",
            },
          })
          .run();
      } catch (err) {
        console.error("[ayolia] Erro ao inserir imagem no editor:", err);
      } finally {
        setUploadingImage(false);
      }
    },
    [currentUserId, itemId]
  );

  const emitPages = useCallback(
    (nextPages: string[]) => {
      const fullHtml = joinDocumentPages(nextPages);
      lastEmittedFull.current = fullHtml;
      onChange(fullHtml);
    },
    [onChange]
  );

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        link: {
          openOnClick: true,
          autolink: true,
          HTMLAttributes: { target: "_blank", rel: "noopener noreferrer" },
        },
        heading: { levels: [1, 2, 3] },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      DocumentImage,
      TextStyle,
      FontFamily,
      FontSize,
      Color,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Youtube.configure({
        nocookie: true,
        controls: true,
        addPasteHandler: true,
        width: 640,
        height: 360,
        HTMLAttributes: { class: "doc-youtube-iframe" },
      }),
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      Placeholder.configure({
        placeholder: placeholder ?? "Escreva o conteúdo desta página do documento…",
      }),
    ],
    content: initialPages[0] ?? "",
    editorProps: {
      attributes: {
        class: `prose ${compact ? "prose-compact" : "prose-a4"}`,
      },
      handlePaste: (_view, event) => {
        const items = Array.from(event.clipboardData?.items ?? []);
        const imageItem = items.find((it) => it.type.startsWith("image/"));
        const ed = editorRef.current;
        if (imageItem) {
          const file = imageItem.getAsFile();
          if (file && ed) {
            event.preventDefault();
            void uploadAndInsertImage(file, ed);
            return true;
          }
        }
        const plainText = event.clipboardData?.getData("text/plain") ?? "";
        const ytUrl = normalizeYoutubeUrl(plainText);
        if (ytUrl && ed) {
          event.preventDefault();
          ed.chain().focus().setYoutubeVideo({ src: ytUrl }).run();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: ed }) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        const pageHtml = ed.getHTML();
        const nextPages = [...pagesRef.current];
        const idx = Math.min(currentPageRef.current, nextPages.length - 1);
        nextPages[idx] = pageHtml;
        pagesRef.current = nextPages;
        setPages(nextPages);
        emitPages(nextPages);
      }, 280);
    },
  });

  // Sincroniza alterações vindas de fora (ex: Realtime ou mudança de item)
  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  useEffect(() => {
    if (!openPopover) return;
    const handleOutside = (e: PointerEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as globalThis.Node)) {
        setOpenPopover(null);
      }
    };
    window.addEventListener("pointerdown", handleOutside);
    return () => window.removeEventListener("pointerdown", handleOutside);
  }, [openPopover]);

  useEffect(() => {
    if (!editor || value === lastEmittedFull.current) return;
    if (!editor.isFocused) {
      const extPages = splitDocumentPages(value);
      const safePageIdx = Math.min(currentPageRef.current, extPages.length - 1);
      setPages(extPages);
      pagesRef.current = extPages;
      setCurrentPage(safePageIdx);
      currentPageRef.current = safePageIdx;
      editor.commands.setContent(extPages[safePageIdx] ?? "", { emitUpdate: false });
      lastEmittedFull.current = value;
    }
  }, [value, editor]);

  // Flush final ao desmontar
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
        if (editor && !editor.isDestroyed) {
          const nextPages = [...pagesRef.current];
          const idx = Math.min(currentPageRef.current, nextPages.length - 1);
          nextPages[idx] = editor.getHTML();
          emitPages(nextPages);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor]
  );

  const flushCurrentPageImmediate = (): string[] => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const nextPages = [...pagesRef.current];
    if (editor && !editor.isDestroyed) {
      const idx = Math.min(currentPageRef.current, nextPages.length - 1);
      nextPages[idx] = editor.getHTML();
    }
    pagesRef.current = nextPages;
    setPages(nextPages);
    emitPages(nextPages);
    return nextPages;
  };

  const goToPage = (targetIndex: number) => {
    if (!editor) return;
    const synced = flushCurrentPageImmediate();
    const clamped = Math.max(0, Math.min(targetIndex, synced.length - 1));
    setCurrentPage(clamped);
    currentPageRef.current = clamped;
    editor.commands.setContent(synced[clamped] ?? "", { emitUpdate: false });
  };

  const handleAddPage = () => {
    if (!editor) return;
    const synced = flushCurrentPageImmediate();
    const insertAt = currentPageRef.current + 1;
    const nextPages = [
      ...synced.slice(0, insertAt),
      "<p></p>",
      ...synced.slice(insertAt),
    ];
    pagesRef.current = nextPages;
    setPages(nextPages);
    setCurrentPage(insertAt);
    currentPageRef.current = insertAt;
    editor.commands.setContent("<p></p>", { emitUpdate: false });
    editor.commands.focus("start");
    emitPages(nextPages);
  };

  const handleDuplicatePage = () => {
    if (!editor) return;
    const synced = flushCurrentPageImmediate();
    const curHtml = synced[currentPageRef.current] ?? "<p></p>";
    const insertAt = currentPageRef.current + 1;
    const nextPages = [
      ...synced.slice(0, insertAt),
      curHtml,
      ...synced.slice(insertAt),
    ];
    pagesRef.current = nextPages;
    setPages(nextPages);
    setCurrentPage(insertAt);
    currentPageRef.current = insertAt;
    editor.commands.setContent(curHtml, { emitUpdate: false });
    emitPages(nextPages);
  };

  const handleRemovePage = () => {
    if (!editor || pagesRef.current.length <= 1) return;
    const synced = flushCurrentPageImmediate();
    if (synced.length <= 1) return;
    const idx = currentPageRef.current;
    const rawText = (synced[idx] || "").replace(/<[^>]+>/g, "").trim();
    const hasImg = /<img\b/i.test(synced[idx] || "");
    if ((rawText.length > 0 || hasImg) && !confirm(`Remover a Página ${idx + 1} deste documento?`)) {
      return;
    }
    const nextPages = synced.filter((_, i) => i !== idx);
    const nextIdx = Math.max(0, Math.min(idx, nextPages.length - 1));
    pagesRef.current = nextPages;
    setPages(nextPages);
    setCurrentPage(nextIdx);
    currentPageRef.current = nextIdx;
    editor.commands.setContent(nextPages[nextIdx] ?? "", { emitUpdate: false });
    emitPages(nextPages);
  };

  const handleExportPdf = () => {
    flushCurrentPageImmediate();
    setTimeout(() => {
      window.print();
    }, 80);
  };

  const state = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      e
        ? {
            canUndo: e.can().undo(),
            canRedo: e.can().redo(),
            h1: e.isActive("heading", { level: 1 }),
            h2: e.isActive("heading", { level: 2 }),
            h3: e.isActive("heading", { level: 3 }),
            bold: e.isActive("bold"),
            italic: e.isActive("italic"),
            underline: e.isActive("underline"),
            strike: e.isActive("strike"),
            code: e.isActive("code"),
            bullet: e.isActive("bulletList"),
            ordered: e.isActive("orderedList"),
            task: e.isActive("taskList"),
            quote: e.isActive("blockquote"),
            link: e.isActive("link"),
            alignLeft: e.isActive({ textAlign: "left" }),
            alignCenter: e.isActive({ textAlign: "center" }),
            alignRight: e.isActive({ textAlign: "right" }),
            alignJustify: e.isActive({ textAlign: "justify" }),
            inTable: e.isActive("table"),
            fontFamily: (e.getAttributes("textStyle").fontFamily as string | undefined) ?? "",
            fontSize: (e.getAttributes("textStyle").fontSize as string | undefined) ?? "",
            color: (e.getAttributes("textStyle").color as string | undefined) ?? "",
            highlight: (e.getAttributes("highlight").color as string | undefined) ?? "",
          }
        : null,
  });

  if (!editor) return <div className="prose prose-skeleton" />;

  const setLink = () => {
    const prev = editor.getAttributes("link").href as string | undefined;
    const url = window.prompt("URL do link", prev ?? "https://");
    if (url === null) return;
    if (url === "") editor.chain().focus().unsetLink().run();
    else editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
  };

  const handleInsertYoutube = (e: React.FormEvent) => {
    e.preventDefault();
    const ytUrl = normalizeYoutubeUrl(youtubeInput);
    if (!ytUrl) {
      setYoutubeError("Cole um link válido do YouTube (watch, youtu.be ou shorts).");
      return;
    }
    editor.chain().focus().setYoutubeVideo({ src: ytUrl }).run();
    setYoutubeInput("");
    setYoutubeError(null);
    setOpenPopover(null);
  };

  type ToolbarBtn =
    | { k: string; icon: React.ReactNode; run: () => void; t: string; active?: boolean; disabled?: boolean }
    | { k: string; sep: true };

  const headingAndInlineBtns: ToolbarBtn[] = [
    { k: "h1", icon: <Heading1 size={15} />, run: () => editor.chain().focus().toggleHeading({ level: 1 }).run(), t: "Título H1", active: state?.h1 },
    { k: "h2", icon: <Heading2 size={15} />, run: () => editor.chain().focus().toggleHeading({ level: 2 }).run(), t: "Subtítulo H2", active: state?.h2 },
    { k: "h3", icon: <Heading3 size={15} />, run: () => editor.chain().focus().toggleHeading({ level: 3 }).run(), t: "Subtítulo H3", active: state?.h3 },
    { k: "sep-inline", sep: true },
    { k: "bold", icon: <Bold size={15} />, run: () => editor.chain().focus().toggleBold().run(), t: "Negrito (Ctrl+B)", active: state?.bold },
    { k: "italic", icon: <Italic size={15} />, run: () => editor.chain().focus().toggleItalic().run(), t: "Itálico (Ctrl+I)", active: state?.italic },
    { k: "underline", icon: <UnderlineIcon size={15} />, run: () => editor.chain().focus().toggleUnderline().run(), t: "Sublinhado (Ctrl+U)", active: state?.underline },
    { k: "strike", icon: <Strikethrough size={15} />, run: () => editor.chain().focus().toggleStrike().run(), t: "Tachado", active: state?.strike },
    { k: "code", icon: <Code size={15} />, run: () => editor.chain().focus().toggleCode().run(), t: "Código inline", active: state?.code },
    { k: "link", icon: <Link2 size={15} />, run: setLink, t: "Link", active: state?.link },
  ];

  const alignAndStructureBtns: ToolbarBtn[] = [
    { k: "alignLeft", icon: <AlignLeft size={15} />, run: () => editor.chain().focus().setTextAlign("left").run(), t: "Alinhar à esquerda", active: state?.alignLeft },
    { k: "alignCenter", icon: <AlignCenter size={15} />, run: () => editor.chain().focus().setTextAlign("center").run(), t: "Centralizar", active: state?.alignCenter },
    { k: "alignRight", icon: <AlignRight size={15} />, run: () => editor.chain().focus().setTextAlign("right").run(), t: "Alinhar à direita", active: state?.alignRight },
    { k: "alignJustify", icon: <AlignJustify size={15} />, run: () => editor.chain().focus().setTextAlign("justify").run(), t: "Justificar", active: state?.alignJustify },
    { k: "sep-lists", sep: true },
    { k: "bullet", icon: <List size={15} />, run: () => editor.chain().focus().toggleBulletList().run(), t: "Lista", active: state?.bullet },
    { k: "ordered", icon: <ListOrdered size={15} />, run: () => editor.chain().focus().toggleOrderedList().run(), t: "Lista numerada", active: state?.ordered },
    { k: "task", icon: <ListChecks size={15} />, run: () => editor.chain().focus().toggleTaskList().run(), t: "Checklist", active: state?.task },
    { k: "quote", icon: <Quote size={15} />, run: () => editor.chain().focus().toggleBlockquote().run(), t: "Citação", active: state?.quote },
    { k: "hr", icon: <Minus size={15} />, run: () => editor.chain().focus().setHorizontalRule().run(), t: "Divisor horizontal (---)" },
    { k: "sep-media", sep: true },
    {
      k: "table",
      icon: <Table2 size={15} />,
      run: () => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
      t: "Inserir tabela 3×3",
      active: state?.inTable,
    },
    {
      k: "image",
      icon: uploadingImage ? <Loader2 size={15} className="spin" /> : <ImageIcon size={15} />,
      run: () => imageInputRef.current?.click(),
      t: "Inserir imagem (PNG, JPG, WebP) ou colar print (Ctrl+V)",
    },
  ];

  return (
    <div className={`doc-editor-root ${compact ? "is-compact" : "is-a4"}`}>
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
        style={{ display: "none" }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file && editor) {
            void uploadAndInsertImage(file, editor);
          }
        }}
      />

      {/* Barra Superior de Paginação + Exportar PDF */}
      <div className="doc-pagination-bar">
        <div className="doc-pagination-controls">
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            disabled={currentPage <= 0}
            onClick={() => goToPage(currentPage - 1)}
            title="Página anterior"
          >
            <ChevronLeft size={14} /> Anterior
          </button>

          <span className="doc-page-indicator">
            Página <strong>{currentPage + 1}</strong> de <strong>{pages.length}</strong>
          </span>

          <button
            type="button"
            className="btn btn-ghost btn-xs"
            disabled={currentPage >= pages.length - 1}
            onClick={() => goToPage(currentPage + 1)}
            title="Próxima página"
          >
            Próxima <ChevronRight size={14} />
          </button>

          <span className="rich-sep" />

          <button
            type="button"
            className="btn btn-secondary btn-xs"
            onClick={handleAddPage}
            title="Adicionar nova página em branco ao documento"
          >
            <Plus size={13} /> Adicionar Página
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={handleDuplicatePage}
            title="Duplicar página atual"
          >
            <Copy size={13} />
          </button>

          {pages.length > 1 && (
            <button
              type="button"
              className="icon-btn icon-btn-danger"
              onClick={handleRemovePage}
              title="Remover página atual"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>

        <div className="doc-pagination-actions">
          <button
            type="button"
            id="doc-export-pdf-btn"
            className="btn btn-ghost btn-xs"
            onClick={handleExportPdf}
            title="Exportar documento A4 como PDF"
          >
            <FileDown size={14} /> Exportar PDF
          </button>
        </div>
      </div>

      {/* Barra de Formatação Rich Text */}
      <div className={`rich ${compact ? "rich-compact" : "rich-a4-container"}`}>
        <div ref={toolbarRef} className="rich-toolbar" role="toolbar">
          {/* Grupo 1: Desfazer / Refazer */}
          <button
            type="button"
            title="Desfazer (Ctrl+Z)"
            disabled={!state?.canUndo}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().undo().run()}
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            title="Refazer (Ctrl+Y)"
            disabled={!state?.canRedo}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().redo().run()}
          >
            <Redo2 size={15} />
          </button>

          <span className="rich-sep" />

          {/* Grupo 2: Fonte & Tamanho */}
          <select
            className="rich-select"
            aria-label="Família da fonte"
            title="Família da fonte"
            value={state?.fontFamily ?? ""}
            onChange={(e) => {
              const v = e.target.value;
              if (!v) editor.chain().focus().unsetFontFamily().run();
              else editor.chain().focus().setFontFamily(v).run();
            }}
          >
            {FONT_FAMILIES.map((f) => (
              <option key={f.label} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>

          <select
            className="rich-select rich-select-size"
            aria-label="Tamanho da fonte"
            title="Tamanho da fonte"
            value={state?.fontSize ?? ""}
            onChange={(e) => {
              const v = e.target.value;
              if (!v) editor.chain().focus().unsetFontSize().run();
              else editor.chain().focus().setFontSize(v).run();
            }}
          >
            <option value="">Tam.</option>
            {FONT_SIZES.map((sz) => (
              <option key={sz} value={sz}>
                {sz}
              </option>
            ))}
          </select>

          <span className="rich-sep" />

          {/* Grupo 3: Títulos & Formatação Inline */}
          {headingAndInlineBtns.map((b) =>
            "sep" in b ? (
              <span key={b.k} className="rich-sep" />
            ) : (
              <button
                key={b.k}
                type="button"
                title={b.t}
                className={b.active ? "is-active" : ""}
                onMouseDown={(e) => e.preventDefault()}
                onClick={b.run}
              >
                {b.icon}
              </button>
            )
          )}

          {/* Grupo 4: Cor do texto & Marca-texto */}
          <div className="rich-popover-wrap">
            <button
              type="button"
              title="Cor do texto"
              className={state?.color || openPopover === "color" ? "is-active" : ""}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setOpenPopover((p) => (p === "color" ? null : "color"))}
            >
              <Palette size={15} style={state?.color ? { color: state.color } : undefined} />
            </button>
            {openPopover === "color" && (
              <div className="rich-popover glass" onMouseDown={(e) => e.preventDefault()}>
                <div className="rich-popover-title">Cor do texto</div>
                <div className="rich-color-grid">
                  {TEXT_COLORS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      className={`rich-color-swatch ${state?.color === c.value ? "is-selected" : ""}`}
                      style={{ background: c.value }}
                      title={c.label}
                      onClick={() => {
                        editor.chain().focus().setColor(c.value).run();
                        setOpenPopover(null);
                      }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  className="rich-popover-clear"
                  onClick={() => {
                    editor.chain().focus().unsetColor().run();
                    setOpenPopover(null);
                  }}
                >
                  Limpar cor
                </button>
              </div>
            )}
          </div>

          <div className="rich-popover-wrap">
            <button
              type="button"
              title="Marca-texto"
              className={state?.highlight || openPopover === "highlight" ? "is-active" : ""}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setOpenPopover((p) => (p === "highlight" ? null : "highlight"))}
            >
              <Highlighter size={15} />
            </button>
            {openPopover === "highlight" && (
              <div className="rich-popover glass" onMouseDown={(e) => e.preventDefault()}>
                <div className="rich-popover-title">Marca-texto</div>
                <div className="rich-color-grid">
                  {HIGHLIGHT_COLORS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      className={`rich-color-swatch ${state?.highlight === c.value ? "is-selected" : ""}`}
                      style={{ background: c.value }}
                      title={c.label}
                      onClick={() => {
                        editor.chain().focus().setHighlight({ color: c.value }).run();
                        setOpenPopover(null);
                      }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  className="rich-popover-clear"
                  onClick={() => {
                    editor.chain().focus().unsetHighlight().run();
                    setOpenPopover(null);
                  }}
                >
                  Limpar cor
                </button>
              </div>
            )}
          </div>

          <span className="rich-sep" />

          {/* Grupo 5: Alinhamento, Listas, Divisor, Tabela e Mídia */}
          {alignAndStructureBtns.map((b) =>
            "sep" in b ? (
              <span key={b.k} className="rich-sep" />
            ) : (
              <button
                key={b.k}
                type="button"
                title={b.t}
                className={b.active ? "is-active" : ""}
                onMouseDown={(e) => e.preventDefault()}
                onClick={b.run}
              >
                {b.icon}
              </button>
            )
          )}

          <div className="rich-popover-wrap">
            <button
              type="button"
              title="Incorporar vídeo do YouTube"
              className={openPopover === "youtube" ? "is-active" : ""}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setYoutubeError(null);
                setOpenPopover((p) => (p === "youtube" ? null : "youtube"));
              }}
            >
              <Video size={15} />
            </button>
            {openPopover === "youtube" && (
              <form className="rich-popover rich-popover-yt glass" onSubmit={handleInsertYoutube}>
                <div className="rich-popover-title">Vídeo do YouTube</div>
                <input
                  autoFocus
                  type="url"
                  className="input input-sm"
                  placeholder="https://youtube.com/watch?v=... ou youtu.be/..."
                  value={youtubeInput}
                  onChange={(e) => {
                    setYoutubeInput(e.target.value);
                    if (youtubeError) setYoutubeError(null);
                  }}
                />
                {youtubeError && <p className="rich-popover-err">{youtubeError}</p>}
                <div className="rich-popover-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => setOpenPopover(null)}
                  >
                    Cancelar
                  </button>
                  <button type="submit" className="btn btn-primary btn-xs">
                    Incorporar
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        {/* Sub-barra contextual quando o cursor está dentro de uma tabela */}
        {state?.inTable && (
          <div className="rich-table-bar" role="toolbar" aria-label="Controles da tabela">
            <span className="rich-table-label">Tabela:</span>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().addRowBefore().run()}
            >
              + Linha acima
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().addRowAfter().run()}
            >
              + Linha abaixo
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().deleteRow().run()}
            >
              − Linha
            </button>
            <span className="rich-sep" />
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().addColumnBefore().run()}
            >
              + Col. antes
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().addColumnAfter().run()}
            >
              + Col. depois
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().deleteColumn().run()}
            >
              − Coluna
            </button>
            <span className="rich-sep" />
            <button
              type="button"
              className="is-danger"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().deleteTable().run()}
            >
              Excluir tabela
            </button>
          </div>
        )}

        {/* Folha A4 interativa da página atual */}
        <div className={compact ? "doc-sheet-compact" : "doc-canvas-backdrop"}>
          <div className={`document-page-sheet ${compact ? "is-compact" : ""}`}>
            <EditorContent editor={editor} />
            <footer className="document-page-footer">
              <span>{title || "Documento"}</span>
              <span>
                Página {currentPage + 1} de {pages.length}
              </span>
            </footer>
          </div>
        </div>
      </div>

      {/* Container exclusivo para impressão / Exportação PDF de todas as páginas em formato A4 */}
      <div className="doc-print-all-pages" aria-hidden="true">
        {pages.map((pageHtml, idx) => (
          <div key={idx} className="document-page-sheet document-page-print-sheet">
            {idx === 0 && title && <h1 className="document-print-main-title">{title}</h1>}
            <div
              className="prose prose-a4"
              dangerouslySetInnerHTML={{ __html: transformHtmlForPrint(pageHtml) }}
            />
            <footer className="document-page-footer">
              <span>{title || "Documento"}</span>
              <span>
                Página {idx + 1} de {pages.length}
              </span>
            </footer>
          </div>
        ))}
      </div>
    </div>
  );
}
