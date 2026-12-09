/**
 * Core data model — every element of the system is an ItemNode.
 * Pages, mind-map nodes, tasks and events share the same shape so a single
 * record can be shown as a page, a canvas node, a Kanban card or a calendar entry.
 */

export type ItemType = "PAGE" | "MINDMAP_NODE" | "TASK" | "EVENT";
export type Status = "BACKLOG" | "TODO" | "DOING" | "DONE";
export type ViewKind = "PAGE" | "CANVAS" | "BOARD";

export const ITEM_TYPES: ItemType[] = ["PAGE", "MINDMAP_NODE", "TASK", "EVENT"];
export const STATUSES: Status[] = ["BACKLOG", "TODO", "DOING", "DONE"];

export const TYPE_LABEL: Record<ItemType, string> = {
  PAGE: "Página",
  MINDMAP_NODE: "Nó de mapa",
  TASK: "Tarefa",
  EVENT: "Evento",
};

export const STATUS_LABEL: Record<Status, string> = {
  BACKLOG: "Brainstorming",
  TODO: "A fazer",
  DOING: "Fazendo",
  DONE: "Concluído",
};

export interface Schedule {
  start_time: string | null; // ISO datetime
  end_time: string | null; // ISO datetime
  google_event_id: string | null; // bidirectional mapping (Phase 3)
  google_event_link?: string | null; // htmlLink to open event in Google Calendar
}

export type AttachmentKind = "drive" | "file" | "web";

export interface Attachment {
  id: string;
  url: string;
  label: string;
  kind: AttachmentKind;
  storage_path?: string;
  size?: number;
  mime_type?: string;
}

export type ProcessShape = "rectangle" | "diamond" | "circle";

export type RecurrenceType = "monthly" | "weekly";

export const WEEKDAY_LABEL: Record<number, string> = {
  0: "Domingo",
  1: "Segunda-feira",
  2: "Terça-feira",
  3: "Quarta-feira",
  4: "Quinta-feira",
  5: "Sexta-feira",
  6: "Sábado",
};

export interface RecurrenceMeta {
  is_recurring?: boolean;
  recurrence_type?: RecurrenceType | null;
  recurrence_day_of_month?: number | null;
  recurrence_day_of_week?: number | null;
  last_recurred_at?: string | null;
}

export interface SubmapNodeItem {
  id: string;
  title: string;
  x: number;
  y: number;
  shape?: ProcessShape;
  color?: string;
  width?: number;
  height?: number;
}

export interface SubmapEdgeItem {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  label?: string;
}

export interface SubmapCanvasData {
  nodes: SubmapNodeItem[];
  edges: SubmapEdgeItem[];
}

export interface LinkHandleMeta {
  sourceHandle?: string | null;
  targetHandle?: string | null;
}

export interface CanvasMeta {
  x: number;
  y: number;
  color?: string | null;
  shape?: ProcessShape | null;
  width?: number | null;
  height?: number | null;
  recurrence?: RecurrenceMeta | null;
  deleted_at?: string | null;
  completed_at?: string | null;
  attendees?: string[] | null;
  google_event_link?: string | null;
  submap_canvas_data?: SubmapCanvasData | null;
  scope_node_id?: string | null;
  custom_pos?: boolean | null;
  link_handles?: Record<string, LinkHandleMeta> | null;
  is_focused?: boolean | null;
  mindmap_edited_at?: string | null;
  last_non_focus_updated_at?: string | null;
}

export interface ItemNode {
  id: string;
  user_id?: string;
  title: string;
  /** Rich text body (HTML produced by the editor). */
  content: string;
  icon: string | null;
  type: ItemType;
  parent_id: string | null;
  project_id: string | null;
  /** Nullable scope node ID: NULL for root project map nodes, or the parent submap's node ID for isolated submap nodes. */
  scope_node_id?: string | null;
  /** null = not tracked on Kanban. Any non-null status makes the item a Kanban card. */
  status: Status | null;
  /** Pinned to the "To Do Today" dashboard. */
  is_today: boolean;
  /** Highlighted as "Em foco" (persisted across devices and readable by Ayo). */
  is_focused?: boolean;
  /** Recurrence configuration for automatic reactivation on scheduled cycle. */
  is_recurring?: boolean;
  recurrence_type?: RecurrenceType | null;
  recurrence_day_of_month?: number | null;
  recurrence_day_of_week?: number | null;
  last_recurred_at?: string | null;
  /** Soft-delete timestamp (ISO). When non-null, item is in the Trash (retained for 7 days). */
  deleted_at?: string | null;
  /** Completion timestamp (ISO). Populated only on status transition to DONE going forward. */
  completed_at?: string | null;
  /** Isolated internal diagram/submap canvas data ("Como mapa") for this node. */
  submap_canvas_data?: SubmapCanvasData | null;
  schedule: Schedule;
  /** List of participant / attendee email addresses. */
  attendees?: string[];
  attachments: Attachment[];
  /** UUIDs of other linked ItemNodes. */
  links: string[];
  canvas: CanvasMeta | null;
  /** Which view opens when the item is clicked in the sidebar. */
  default_view: ViewKind;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface Project {
  id: string;
  name: string;
  color: string;
  icon: string | null;
  sort_order?: number | null;
  created_at: string;
  page_id?: string | null;
  is_archived?: boolean;
}

export type SharePermission = "read" | "write";

export interface ItemShare {
  id: string;
  item_id: string;
  invited_email: string;
  permission: SharePermission;
  created_by: string;
  created_at: string;
}

export const emptySchedule = (): Schedule => ({
  start_time: null,
  end_time: null,
  google_event_id: null,
});
