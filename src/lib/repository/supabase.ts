import type { SupabaseClient } from "@supabase/supabase-js";
import type { ItemNode, ItemShare, Project } from "../types";
import type { RemoteChange, Repository, Snapshot } from "./types";

/* Row shapes in Postgres (schedule and links are flattened / normalised). */
interface ItemRow {
  id: string;
  user_id?: string;
  title: string;
  content: string;
  icon: string | null;
  type: ItemNode["type"];
  parent_id: string | null;
  project_id: string | null;
  scope_node_id?: string | null;
  status: ItemNode["status"];
  is_today: boolean;
  is_focused?: boolean;
  is_recurring?: boolean;
  recurrence_type?: ItemNode["recurrence_type"];
  recurrence_day_of_month?: number | null;
  recurrence_day_of_week?: number | null;
  last_recurred_at?: string | null;
  deleted_at?: string | null;
  completed_at?: string | null;
  submap_canvas_data?: ItemNode["submap_canvas_data"];
  start_time: string | null;
  end_time: string | null;
  google_event_id: string | null;
  google_event_link?: string | null;
  attendees?: string[];
  attachments: ItemNode["attachments"];
  links: string[];
  canvas: ItemNode["canvas"];
  default_view: ItemNode["default_view"];
  sort_order: number;
  created_at: string;
  updated_at: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_TYPES = new Set<ItemNode["type"]>(["PAGE", "MINDMAP_NODE", "TASK", "EVENT"]);
const VALID_STATUSES = new Set<NonNullable<ItemNode["status"]>>(["BACKLOG", "TODO", "DOING", "DONE"]);
const VALID_VIEWS = new Set<ItemNode["default_view"]>(["PAGE", "CANVAS", "BOARD"]);
const VALID_RECURRENCE = new Set<NonNullable<ItemNode["recurrence_type"]>>(["monthly", "weekly"]);

const toRow = (n: ItemNode, userId: string, includeRecurrenceCols = true): ItemRow => {
  const nowIso = new Date().toISOString();
  const isFocused = Boolean(n.is_focused);
  const isRecurring = Boolean(n.is_recurring);
  const recurrenceType =
    isRecurring && n.recurrence_type && VALID_RECURRENCE.has(n.recurrence_type)
      ? n.recurrence_type
      : null;
  const recurrenceDayOfMonth =
    isRecurring &&
    recurrenceType === "monthly" &&
    typeof n.recurrence_day_of_month === "number" &&
    n.recurrence_day_of_month >= 1 &&
    n.recurrence_day_of_month <= 31
      ? Math.trunc(n.recurrence_day_of_month)
      : null;
  const recurrenceDayOfWeek =
    isRecurring &&
    recurrenceType === "weekly" &&
    typeof n.recurrence_day_of_week === "number" &&
    n.recurrence_day_of_week >= 0 &&
    n.recurrence_day_of_week <= 6
      ? Math.trunc(n.recurrence_day_of_week)
      : null;
  const lastRecurredAt = n.last_recurred_at || null;
  const deletedAt = n.deleted_at || null;
  const completedAt = n.completed_at || null;
  const attendeesList = Array.isArray(n.attendees)
    ? n.attendees.map((e) => String(e).trim()).filter(Boolean)
    : [];
  const googleEventLink = n.schedule?.google_event_link || null;
  const submapCanvasData =
    n.submap_canvas_data &&
    Array.isArray(n.submap_canvas_data.nodes) &&
    (n.submap_canvas_data.nodes.length > 0 || (n.submap_canvas_data.edges?.length ?? 0) > 0)
      ? {
          nodes: n.submap_canvas_data.nodes,
          edges: Array.isArray(n.submap_canvas_data.edges) ? n.submap_canvas_data.edges : [],
        }
      : null;
  const scopeNodeId = n.scope_node_id && UUID_RE.test(n.scope_node_id) ? n.scope_node_id : null;

  // Store recurrence, soft-delete, and attendees metadata inside canvas JSONB as well so it works seamlessly even before SQL migrations 0003/0005/0006 are run.
  let canvasPayload: ItemNode["canvas"] = n.canvas ? { ...n.canvas } : null;
  if (isRecurring || lastRecurredAt) {
    canvasPayload = {
      x: canvasPayload?.x ?? 0,
      y: canvasPayload?.y ?? 0,
      ...(canvasPayload ?? {}),
      recurrence: {
        is_recurring: isRecurring,
        recurrence_type: recurrenceType,
        recurrence_day_of_month: recurrenceDayOfMonth,
        recurrence_day_of_week: recurrenceDayOfWeek,
        last_recurred_at: lastRecurredAt,
      },
    };
  } else if (canvasPayload?.recurrence) {
    const { recurrence: _removed, ...restCanvas } = canvasPayload;
    canvasPayload = Object.keys(restCanvas).length > 0 ? (restCanvas as ItemNode["canvas"]) : null;
  }

  if (deletedAt) {
    canvasPayload = {
      x: canvasPayload?.x ?? 0,
      y: canvasPayload?.y ?? 0,
      ...(canvasPayload ?? {}),
      deleted_at: deletedAt,
    };
  } else if (canvasPayload?.deleted_at) {
    const { deleted_at: _removedDel, ...restCanvas } = canvasPayload;
    canvasPayload = Object.keys(restCanvas).length > 0 ? (restCanvas as ItemNode["canvas"]) : null;
  }

  if (completedAt) {
    canvasPayload = {
      x: canvasPayload?.x ?? 0,
      y: canvasPayload?.y ?? 0,
      ...(canvasPayload ?? {}),
      completed_at: completedAt,
    };
  } else if (canvasPayload?.completed_at) {
    const { completed_at: _removedComp, ...restCanvas } = canvasPayload;
    canvasPayload = Object.keys(restCanvas).length > 0 ? (restCanvas as ItemNode["canvas"]) : null;
  }

  if (attendeesList.length > 0) {
    canvasPayload = {
      x: canvasPayload?.x ?? 0,
      y: canvasPayload?.y ?? 0,
      ...(canvasPayload ?? {}),
      attendees: attendeesList,
    };
  } else if (canvasPayload?.attendees) {
    const { attendees: _removedAtt, ...restCanvas } = canvasPayload;
    canvasPayload = Object.keys(restCanvas).length > 0 ? (restCanvas as ItemNode["canvas"]) : null;
  }

  if (googleEventLink) {
    canvasPayload = {
      x: canvasPayload?.x ?? 0,
      y: canvasPayload?.y ?? 0,
      ...(canvasPayload ?? {}),
      google_event_link: googleEventLink,
    };
  } else if (canvasPayload?.google_event_link) {
    const { google_event_link: _removedLink, ...restCanvas } = canvasPayload;
    canvasPayload = Object.keys(restCanvas).length > 0 ? (restCanvas as ItemNode["canvas"]) : null;
  }

  if (submapCanvasData) {
    canvasPayload = {
      x: canvasPayload?.x ?? 0,
      y: canvasPayload?.y ?? 0,
      ...(canvasPayload ?? {}),
      submap_canvas_data: submapCanvasData,
    };
  } else if (canvasPayload?.submap_canvas_data) {
    const { submap_canvas_data: _removedSubmap, ...restCanvas } = canvasPayload;
    canvasPayload = Object.keys(restCanvas).length > 0 ? (restCanvas as ItemNode["canvas"]) : null;
  }

  if (scopeNodeId) {
    canvasPayload = {
      x: canvasPayload?.x ?? 0,
      y: canvasPayload?.y ?? 0,
      ...(canvasPayload ?? {}),
      scope_node_id: scopeNodeId,
    };
  } else if (canvasPayload?.scope_node_id) {
    const { scope_node_id: _removedScope, ...restCanvas } = canvasPayload;
    canvasPayload = Object.keys(restCanvas).length > 0 ? (restCanvas as ItemNode["canvas"]) : null;
  }

  if (isFocused) {
    canvasPayload = {
      x: canvasPayload?.x ?? 0,
      y: canvasPayload?.y ?? 0,
      ...(canvasPayload ?? {}),
      is_focused: true,
    };
  } else if (canvasPayload?.is_focused) {
    const { is_focused: _removedFocused, ...restCanvas } = canvasPayload;
    canvasPayload = Object.keys(restCanvas).length > 0 ? (restCanvas as ItemNode["canvas"]) : null;
  }

  const baseRow: ItemRow = {
    id: n.id,
    user_id: n.user_id && UUID_RE.test(n.user_id) ? n.user_id : userId,
    title: typeof n.title === "string" ? n.title : "",
    content: typeof n.content === "string" ? n.content : "",
    icon: n.icon ?? null,
    type: VALID_TYPES.has(n.type) ? n.type : "PAGE",
    parent_id: n.parent_id && UUID_RE.test(n.parent_id) ? n.parent_id : null,
    project_id: n.project_id && UUID_RE.test(n.project_id) ? n.project_id : null,
    status: n.status && VALID_STATUSES.has(n.status) ? n.status : null,
    is_today: Boolean(n.is_today),
    start_time: n.schedule?.start_time || null,
    end_time: n.schedule?.end_time || null,
    google_event_id: n.schedule?.google_event_id || null,
    attachments: Array.isArray(n.attachments) ? n.attachments : [],
    links: Array.isArray(n.links) ? n.links.filter((l) => typeof l === "string" && UUID_RE.test(l)) : [],
    canvas: canvasPayload,
    default_view: VALID_VIEWS.has(n.default_view) ? n.default_view : "PAGE",
    sort_order: typeof n.sort_order === "number" && Number.isFinite(n.sort_order) ? n.sort_order : 0,
    created_at: n.created_at || nowIso,
    updated_at: n.updated_at || nowIso,
  };

  if (includeRecurrenceCols) {
    baseRow.is_focused = isFocused;
    baseRow.is_recurring = isRecurring;
    baseRow.recurrence_type = recurrenceType;
    baseRow.recurrence_day_of_month = recurrenceDayOfMonth;
    baseRow.recurrence_day_of_week = recurrenceDayOfWeek;
    baseRow.last_recurred_at = lastRecurredAt;
    baseRow.deleted_at = deletedAt;
    baseRow.completed_at = completedAt;
    baseRow.attendees = attendeesList;
    baseRow.google_event_link = googleEventLink;
    baseRow.submap_canvas_data = submapCanvasData;
    baseRow.scope_node_id = scopeNodeId;
  }

  return baseRow;
};

const fromRow = (r: ItemRow): ItemNode => {
  const isFocused = Boolean(r.is_focused) || Boolean(r.canvas?.is_focused);
  const recMeta = r.canvas?.recurrence;
  const isRecurring =
    typeof r.is_recurring === "boolean" ? r.is_recurring : Boolean(recMeta?.is_recurring);
  const recurrenceType = r.recurrence_type ?? recMeta?.recurrence_type ?? null;
  const recurrenceDayOfMonth =
    r.recurrence_day_of_month ?? recMeta?.recurrence_day_of_month ?? null;
  const recurrenceDayOfWeek =
    r.recurrence_day_of_week ?? recMeta?.recurrence_day_of_week ?? null;
  const lastRecurredAt = r.last_recurred_at ?? recMeta?.last_recurred_at ?? null;
  const deletedAt = r.deleted_at ?? r.canvas?.deleted_at ?? null;
  const completedAt = r.completed_at ?? r.canvas?.completed_at ?? null;
  const attendees =
    Array.isArray(r.attendees) && r.attendees.length > 0
      ? r.attendees
      : Array.isArray(r.canvas?.attendees)
      ? r.canvas!.attendees!
      : [];
  const googleEventLink = r.google_event_link ?? r.canvas?.google_event_link ?? null;
  const submapCanvasData = r.submap_canvas_data ?? r.canvas?.submap_canvas_data ?? null;
  const scopeNodeId = r.scope_node_id ?? r.canvas?.scope_node_id ?? null;

  return {
    id: r.id,
    user_id: r.user_id,
    title: r.title ?? "",
    content: r.content ?? "",
    icon: r.icon,
    type: r.type,
    parent_id: r.parent_id,
    project_id: r.project_id,
    scope_node_id: scopeNodeId,
    status: r.status,
    is_today: !!r.is_today,
    is_focused: isFocused,
    is_recurring: isRecurring,
    recurrence_type: recurrenceType,
    recurrence_day_of_month: recurrenceDayOfMonth,
    recurrence_day_of_week: recurrenceDayOfWeek,
    last_recurred_at: lastRecurredAt,
    deleted_at: deletedAt,
    completed_at: completedAt,
    submap_canvas_data: submapCanvasData,
    schedule: {
      start_time: r.start_time,
      end_time: r.end_time,
      google_event_id: r.google_event_id,
      google_event_link: googleEventLink,
    },
    attendees,
    attachments: r.attachments ?? [],
    links: r.links ?? [],
    canvas: r.canvas,
    default_view: r.default_view ?? "PAGE",
    sort_order: r.sort_order ?? 0,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
};

const OPTIONAL_ITEM_COLUMNS = new Set([
  "is_focused",
  "is_recurring",
  "recurrence_type",
  "recurrence_day_of_month",
  "recurrence_day_of_week",
  "last_recurred_at",
  "deleted_at",
  "completed_at",
  "attendees",
  "google_event_link",
  "submap_canvas_data",
  "scope_node_id",
]);

function extractMissingColumn(err: unknown): string | null {
  const msg =
    typeof err === "object" && err !== null && "message" in err
      ? String((err as { message: unknown }).message)
      : String(err ?? "");
  // PostgREST schema cache error: Could not find the 'xyz' column of 'item_nodes' in the schema cache
  const pgrst = msg.match(/Could not find the '([a-zA-Z0-9_]+)' column/);
  if (pgrst?.[1]) return pgrst[1];
  // Postgres error: column "xyz" of relation "item_nodes" does not exist
  const pg = msg.match(/column "([a-zA-Z0-9_]+)" of relation "item_nodes" does not exist/);
  if (pg?.[1]) return pg[1];
  return null;
}

export class SupabaseRepository implements Repository {
  readonly kind = "supabase" as const;
  private static readonly PAGE_SIZE = 1000;
  private static readonly CHUNK_SIZE = 200;
  private unsupportedItemColumns = new Set<string>();

  constructor(private client: SupabaseClient, private userId: string) {}

  private async fetchAllRows<T>(table: string, ownerOnly = false): Promise<T[]> {
    const allRows: T[] = [];
    let from = 0;

    while (true) {
      const to = from + SupabaseRepository.PAGE_SIZE - 1;
      let query = this.client.from(table).select("*");
      // Isolamento rigoroso por dono (além do RLS): projetos só do usuário logado
      if (ownerOnly) query = query.eq("user_id", this.userId);
      const { data, error } = await query
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to);

      if (error) throw error;
      const batch = (data as T[]) ?? [];
      allRows.push(...batch);

      if (batch.length < SupabaseRepository.PAGE_SIZE) {
        break;
      }
      from += SupabaseRepository.PAGE_SIZE;
    }

    return allRows;
  }

  async loadAll(): Promise<Snapshot> {
    const [itemRows, projectRows, shareRows] = await Promise.all([
      this.fetchAllRows<ItemRow>("item_nodes"),
      this.fetchAllRows<Project>("projects", true),
      this.fetchAllRows<ItemShare>("item_node_shares").catch(() => [] as ItemShare[]),
    ]);
    return {
      items: itemRows.map(fromRow),
      projects: projectRows.map((p) => ({
        ...p,
        sort_order: typeof p.sort_order === "number" && Number.isFinite(p.sort_order) ? p.sort_order : null,
        is_archived: Boolean(p.is_archived),
      })),
      shares: shareRows,
      currentUserId: this.userId,
    };
  }

  async upsertItems(items: ItemNode[]) {
    if (!items.length) return;
    const stripUnsupported = (row: ItemRow): Record<string, unknown> => {
      if (this.unsupportedItemColumns.size === 0) return row as unknown as Record<string, unknown>;
      const copy = { ...(row as unknown as Record<string, unknown>) };
      for (const col of this.unsupportedItemColumns) {
        delete copy[col];
      }
      return copy;
    };

    for (let i = 0; i < items.length; i += SupabaseRepository.CHUNK_SIZE) {
      const slice = items.slice(i, i + SupabaseRepository.CHUNK_SIZE);
      let persisted = false;

      for (let attempt = 0; attempt <= OPTIONAL_ITEM_COLUMNS.size; attempt++) {
        const chunk = slice.map((item) => stripUnsupported(toRow(item, this.userId, true)));
        const { error } = await this.client.from("item_nodes").upsert(chunk);
        if (!error) {
          persisted = true;
          break;
        }
        const missingCol = extractMissingColumn(error);
        if (missingCol && OPTIONAL_ITEM_COLUMNS.has(missingCol) && !this.unsupportedItemColumns.has(missingCol)) {
          this.unsupportedItemColumns.add(missingCol);
          continue;
        }
        break;
      }

      if (!persisted) {
        // Fallback if multiple optional columns are unavailable on Supabase
        const fallbackChunk = slice.map((item) => toRow(item, this.userId, false));
        const { error: fallbackError } = await this.client.from("item_nodes").upsert(fallbackChunk);
        if (fallbackError) throw fallbackError;
      }
    }
  }

  async deleteItems(ids: string[]) {
    if (!ids.length) return;
    for (let i = 0; i < ids.length; i += SupabaseRepository.CHUNK_SIZE) {
      const chunk = ids.slice(i, i + SupabaseRepository.CHUNK_SIZE);
      const { error } = await this.client.from("item_nodes").delete().in("id", chunk);
      if (error) throw error;
    }
  }

  async upsertProjects(projects: Project[]) {
    if (!projects.length) return;
    const buildRow = (p: Project, includeOptional: boolean) => {
      const row: Record<string, unknown> = {
        id: p.id,
        name: p.name,
        color: p.color,
        icon: p.icon,
        created_at: p.created_at,
        user_id: this.userId,
      };
      if (includeOptional) {
        row.is_archived = Boolean(p.is_archived);
        if (typeof p.sort_order === "number" && Number.isFinite(p.sort_order)) {
          row.sort_order = p.sort_order;
        }
      }
      return row;
    };
    const rows = projects.map((p) => buildRow(p, true));
    const { error } = await this.client.from("projects").upsert(rows);
    if (error) {
      const fallbackRows = projects.map((p) => buildRow(p, false));
      const { error: fallbackError } = await this.client.from("projects").upsert(fallbackRows);
      if (fallbackError) throw fallbackError;
    }
  }

  async deleteProjects(ids: string[]) {
    if (!ids.length) return;
    const { error } = await this.client.from("projects").delete().in("id", ids);
    if (error) throw error;
  }

  subscribe(onChange: (c: RemoteChange) => void) {
    const channelTopic = `ayolia-changes-${crypto.randomUUID()}`;
    const channel = this.client
      .channel(channelTopic)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "item_nodes" },
        (payload) => {
          if (payload.eventType === "DELETE") {
            onChange({ table: "items", kind: "delete", id: (payload.old as ItemRow).id });
          } else {
            onChange({ table: "items", kind: "upsert", record: fromRow(payload.new as ItemRow) });
          }
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "projects" },
        (payload) => {
          if (payload.eventType === "DELETE") {
            onChange({ table: "projects", kind: "delete", id: (payload.old as Project).id });
          } else {
            onChange({ table: "projects", kind: "upsert", record: payload.new as Project });
          }
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "item_node_shares" },
        (payload) => {
          if (payload.eventType === "DELETE") {
            onChange({ table: "shares", kind: "delete", id: (payload.old as ItemShare).id });
          } else {
            onChange({ table: "shares", kind: "upsert", record: payload.new as ItemShare });
          }
        },
      )
      .subscribe();
    return () => {
      void this.client.removeChannel(channel);
    };
  }
}
