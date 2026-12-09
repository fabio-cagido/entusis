import type { AttachmentKind, ItemNode } from "./types";

export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

export function formatWhen(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);
  const time = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `Hoje ${time}`;
  if (d.toDateString() === tomorrow.toDateString()) return `Amanhã ${time}`;
  return `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })} ${time}`;
}

export function detectAttachmentKind(url: string): AttachmentKind {
  if (/drive\.google\.com|docs\.google\.com/.test(url)) return "drive";
  if (/^file:|^[a-zA-Z]:\\|^\//.test(url)) return "file";
  return "web";
}

export function hasRichTextContent(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;

  if (trimmed.startsWith("{") && trimmed.includes('"type"')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      let textFound = false;
      const walk = (node: unknown) => {
        if (textFound || !node || typeof node !== "object") return;
        const n = node as { text?: unknown; content?: unknown[] };
        if (typeof n.text === "string" && n.text.replace(/\u00a0/g, " ").trim().length > 0) {
          textFound = true;
          return;
        }
        if (Array.isArray(n.content)) {
          n.content.forEach(walk);
        }
      };
      walk(parsed);
      return textFound;
    } catch {
      // fallback to HTML stripping
    }
  }

  const plain = trimmed
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;|&#xA0;/gi, " ")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > 0 || /<(?:img|iframe)\b|data-youtube-video/i.test(trimmed);
}

export function typeIcon(it: Pick<ItemNode, "icon" | "type" | "default_view">): string {
  if (it.icon) return it.icon;
  if (it.default_view === "CANVAS") return "🧠";
  switch (it.type) {
    case "TASK":
      return "☑️";
    case "EVENT":
      return "📅";
    case "MINDMAP_NODE":
      return "🔹";
    default:
      return "📄";
  }
}
