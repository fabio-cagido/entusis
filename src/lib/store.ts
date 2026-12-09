"use client";

import { create } from "zustand";
import type { ItemNode, ItemShare, Project, Status } from "./types";
import { WEEKDAY_LABEL } from "./types";
import type { Repository, RemoteChange } from "./repository/types";
import { LocalRepository } from "./repository/local";
import { getSupabase, isSupabaseConfigured } from "./supabase/client";
import { buildSeed, buildWelcomeSeed, newItem } from "./seed";

type Theme = "system" | "light" | "dark";
type SyncState = "idle" | "saving" | "error";
export type TodayTaskFilter = "all" | "doing";

export const TRASH_RETENTION_DAYS = 7;
export const TRASH_RETENTION_MS = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const LAST_OPENED_STORAGE_KEY = "ayolia_last_opened_items";

function loadLastOpenedAt(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(LAST_OPENED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof k === "string" && typeof v === "number" && Number.isFinite(v) && v > 0) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveLastOpenedAt(map: Record<string, number>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LAST_OPENED_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function extractFocusedIds(items: Record<string, ItemNode>): string[] {
  return Object.values(items)
    .filter((it) => Boolean(it.is_focused))
    .map((it) => it.id);
}

export const KANBAN_STATUS_NODES: {
  status: Status;
  title: string;
  icon: string;
  color: string;
  sort_order: number;
}[] = [
  { status: "BACKLOG", title: "Brainstorming", icon: "💡", color: "#94a3b8", sort_order: 0 },
  { status: "TODO", title: "A Fazer", icon: "📝", color: "#38bdf8", sort_order: 10 },
  { status: "DOING", title: "Fazendo", icon: "⚡", color: "#facc15", sort_order: 20 },
  { status: "DONE", title: "Concluído", icon: "✅", color: "#2dd4bf", sort_order: 30 },
];

export function isKanbanRootTitle(title: string | null | undefined): boolean {
  const norm = (title || "")
    .replace(/^📋\s*/, "")
    .trim()
    .toLowerCase();
  return norm === "kanban";
}

export function statusFromKanbanNodeTitle(title: string | null | undefined): Status | null {
  const norm = (title || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .trim()
    .toLowerCase();
  if (norm === "brainstorming" || norm === "brainstorm" || norm === "backlog") return "BACKLOG";
  if (norm === "a fazer" || norm === "todo") return "TODO";
  if (norm === "fazendo" || norm === "doing" || norm === "em andamento") return "DOING";
  if (norm === "concluido" || norm === "concluidas" || norm === "done") return "DONE";
  return null;
}

export function getWeekBucketTitle(date: Date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const weekOfMonth = Math.ceil(date.getDate() / 7);
  return `${month}-Semana ${weekOfMonth}`;
}

export function getKanbanStatusForNode(
  items: Record<string, ItemNode>,
  nodeId: string | null | undefined
): Status | null {
  if (!nodeId || !items[nodeId]) return null;
  const node = items[nodeId];
  const direct = statusFromKanbanNodeTitle(node.title);
  if (direct) return direct;
  // Sub-nó temporal de semana filho direto do nó "Concluído"
  if (node.status === null && node.parent_id && items[node.parent_id]) {
    const parentStatus = statusFromKanbanNodeTitle(items[node.parent_id].title);
    if (parentStatus === "DONE") return "DONE";
  }
  return null;
}

export function isChildOfKanbanStatusNode(
  items: Record<string, ItemNode>,
  item: ItemNode | null | undefined
): boolean {
  if (!item?.parent_id) return false;
  const parent = items[item.parent_id];
  if (!parent) return false;
  const parentStatus = statusFromKanbanNodeTitle(parent.title);
  if (parentStatus) {
    if (parent.parent_id && items[parent.parent_id]) {
      return isKanbanRootTitle(items[parent.parent_id].title);
    }
    return parent.status === null;
  }
  // Caso a tarefa esteja dentro de um sub-nó de semana filho de "Concluído"
  if (parent.status === null && parent.parent_id && items[parent.parent_id]) {
    const grandParent = items[parent.parent_id];
    if (statusFromKanbanNodeTitle(grandParent.title) === "DONE") {
      if (grandParent.parent_id && items[grandParent.parent_id]) {
        return isKanbanRootTitle(items[grandParent.parent_id].title);
      }
      return grandParent.status === null;
    }
  }
  return false;
}

export function findProjectKanbanStatusNode(
  items: Record<string, ItemNode>,
  projectId: string | null | undefined,
  status: Status,
  projectRootId?: string | null
): ItemNode | null {
  if (!projectId && !projectRootId) return null;
  const all = Object.values(items);
  const kanbanRoot = all.find(
    (it) =>
      isKanbanRootTitle(it.title) &&
      ((projectRootId && it.parent_id === projectRootId) ||
        (projectId && it.project_id === projectId))
  );
  if (!kanbanRoot) return null;
  return (
    all.find(
      (it) =>
        it.parent_id === kanbanRoot.id && statusFromKanbanNodeTitle(it.title) === status
    ) ?? null
  );
}

function injectKanbanBranchIntoMap(
  itemsMap: Record<string, ItemNode>,
  pr: Project,
  rootPage: ItemNode,
  userId?: string | null
): string[] {
  const touched: string[] = [];

  if (!rootPage.canvas) {
    rootPage.canvas = { x: 0, y: 0, color: pr.color || "#8b7bff" };
    touched.push(rootPage.id);
  }

  const rootX = rootPage.canvas?.x ?? 0;
  const rootY = rootPage.canvas?.y ?? 0;

  // Coleta todos os descendentes já existentes do mapa do projeto para calcular área livre sem sobreposição
  const existingDescendants = descendantsOf(itemsMap, rootPage.id);
  const existingPlaced = existingDescendants.filter((n) => n.canvas && !isKanbanRootTitle(n.title));

  let kanbanNode = Object.values(itemsMap).find(
    (it) => it.parent_id === rootPage.id && isKanbanRootTitle(it.title)
  );

  // Calcula Y livre abaixo de todos os nós existentes (ou alinhado à raiz se não houver nós posicionados)
  let kanbanCenterY = rootY;
  if (existingPlaced.length > 0) {
    const maxBottomY = Math.max(
      rootY + 60,
      ...existingPlaced.map((n) => (n.canvas?.y ?? 0) + (n.canvas?.height ?? 60))
    );
    kanbanCenterY = maxBottomY + 180;
  }

  const kanbanX = rootX + 280;

  if (!kanbanNode) {
    kanbanNode = newItem({
      title: "📋 Kanban",
      icon: "📋",
      type: "MINDMAP_NODE",
      parent_id: rootPage.id,
      project_id: pr.id,
      status: null,
      sort_order: 900,
      ...(userId ? { user_id: userId } : {}),
      canvas: {
        x: kanbanX,
        y: kanbanCenterY,
        color: pr.color || "#8b7bff",
      },
    });
    itemsMap[kanbanNode.id] = kanbanNode;
    touched.push(kanbanNode.id);
  } else if (!kanbanNode.canvas) {
    kanbanNode.canvas = {
      x: kanbanX,
      y: kanbanCenterY,
      color: pr.color || "#8b7bff",
    };
    touched.push(kanbanNode.id);
  }

  const baseKanbanX = kanbanNode.canvas?.x ?? kanbanX;
  const baseKanbanY = kanbanNode.canvas?.y ?? kanbanCenterY;
  const statusX = baseKanbanX + 260;

  for (let idx = 0; idx < KANBAN_STATUS_NODES.length; idx++) {
    const def = KANBAN_STATUS_NODES[idx];
    const existingStatusNode = Object.values(itemsMap).find(
      (it) =>
        it.parent_id === kanbanNode!.id &&
        statusFromKanbanNodeTitle(it.title) === def.status
    );
    const statusY = Math.round(baseKanbanY + (idx - 1.5) * 86);
    if (!existingStatusNode) {
      const statusNode = newItem({
        title: def.title,
        icon: def.icon,
        type: "MINDMAP_NODE",
        parent_id: kanbanNode.id,
        project_id: pr.id,
        status: null,
        sort_order: def.sort_order,
        ...(userId ? { user_id: userId } : {}),
        canvas: {
          x: statusX,
          y: statusY,
          color: def.color,
        },
      });
      itemsMap[statusNode.id] = statusNode;
      touched.push(statusNode.id);
    } else {
      let updatedExisting = false;
      if (!existingStatusNode.canvas) {
        existingStatusNode.canvas = {
          x: statusX,
          y: statusY,
          color: def.color,
        };
        updatedExisting = true;
      }
      // Atualiza retroativamente o nó antigo "Backlog" para "Brainstorming" (💡)
      if (
        def.status === "BACKLOG" &&
        existingStatusNode.title.trim().toLowerCase().includes("backlog")
      ) {
        existingStatusNode.title = def.title;
        existingStatusNode.icon = def.icon;
        updatedExisting = true;
      }
      if (updatedExisting) {
        touched.push(existingStatusNode.id);
      }
    }
  }

  return touched;
}

interface State {
  ready: boolean;
  repo: Repository | null;
  currentUserId: string | null;
  items: Record<string, ItemNode>;
  trashedItems: Record<string, ItemNode>;
  projects: Record<string, Project>;
  shares: Record<string, ItemShare>;
  favorites: string[];
  drawerId: string | null;
  shareModalItemId: string | null;
  trashModalOpen: boolean;
  copilotOpen: boolean;
  copilotContext: { projectId?: string | null; rootNodeId?: string | null } | null;
  theme: Theme;
  sync: SyncState;
  syncError: string | null;
  sidebarCollapsed: boolean;
  todayTaskFilter: TodayTaskFilter;
  focusedTaskIds: string[];
  lastOpenedAt: Record<string, number>;

  init(repo?: Repository): Promise<void>;
  markItemOpened(id: string): void;
  ensureProjectKanbanBranch(projectId: string): void;
  checkRecurringTasks(): number;
  purgeExpiredTrash(): number;
  createItem(p: Partial<ItemNode>): ItemNode;
  addItems(newItems: ItemNode[]): Promise<void>;
  flushNow(): Promise<void>;
  clearSyncError(): void;
  updateItem(id: string, patch: Partial<ItemNode>): void;
  updateItems(patches: { id: string; patch: Partial<ItemNode> }[]): void;
  deleteItem(id: string): void;
  restoreItem(id: string): void;
  permanentlyDeleteItem(id: string): void;
  emptyTrash(): void;
  duplicateItem(id: string): ItemNode | null;
  moveItem(id: string, parentId: string | null): void;
  toggleLink(a: string, b: string): void;

  createProject(p: Partial<Project>): Project;
  updateProject(id: string, patch: Partial<Project>): void;
  reorderProjects(orderedIds: string[]): void;
  toggleProjectArchived(id: string): Promise<boolean>;
  deleteProject(id: string): void;
  duplicateProject(id: string): Project | null;

  toggleFavorite(id: string): void;
  openDrawer(id: string | null): void;
  openShareModal(id: string | null): void;
  openTrashModal(open: boolean): void;
  openCopilot(open: boolean, ctx?: { projectId?: string | null; rootNodeId?: string | null }): void;
  upsertShareLocal(share: ItemShare): void;
  removeShareLocal(shareId: string): void;
  setTheme(t: Theme): void;
  toggleSidebar(): void;
  setSidebarCollapsed(collapsed: boolean): void;
  setTodayTaskFilter(filter: TodayTaskFilter): void;
  toggleTaskFocus(id: string): void;
  clearFocusedTasks(): void;
  applyRemote(c: RemoteChange): void;
}

/* ---------- debounced write queue ---------- */
const pendingItems = new Set<string>();
const pendingItemDeletes = new Set<string>();
const pendingProjects = new Set<string>();
const pendingProjectDeletes = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let unloadFlushRegistered = false;

export const useStore = create<State>((set, get) => {
  const schedule = () => {
    if (flushTimer) clearTimeout(flushTimer);
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    set({ sync: "saving" });
    flushTimer = setTimeout(() => {
      void flush(false);
    }, 450);
  };

  const flush = async (throwOnError = false) => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    const { repo, items, trashedItems, projects } = get();
    if (!repo) return;

    const itemIds = [...pendingItems];
    const del = [...pendingItemDeletes];
    const projIds = [...pendingProjects];
    const pDel = [...pendingProjectDeletes];

    if (itemIds.length === 0 && del.length === 0 && projIds.length === 0 && pDel.length === 0) {
      set({ sync: "idle", syncError: null });
      return;
    }

    const up = itemIds.map((id) => items[id] ?? trashedItems[id]).filter(Boolean);
    const pUp = projIds.map((id) => projects[id]).filter(Boolean);

    set({ sync: "saving" });

    try {
      // Parents must exist before children (FK) — sort by depth.
      const lookupItem = (id: string) => items[id] ?? trashedItems[id];
      const depth = (n: ItemNode) => {
        let d = 0;
        let p = n.parent_id;
        while (p && lookupItem(p) && d < 100) {
          d++;
          p = lookupItem(p)!.parent_id;
        }
        return d;
      };
      up.sort((a, b) => depth(a) - depth(b));

      if (pUp.length > 0) {
        await repo.upsertProjects(pUp);
        projIds.forEach((id) => pendingProjects.delete(id));
      } else {
        projIds.forEach((id) => pendingProjects.delete(id));
      }

      if (up.length > 0) {
        await repo.upsertItems(up);
        itemIds.forEach((id) => pendingItems.delete(id));
      } else {
        itemIds.forEach((id) => pendingItems.delete(id));
      }

      if (del.length > 0) {
        await repo.deleteItems(del);
        del.forEach((id) => pendingItemDeletes.delete(id));
      }

      if (pDel.length > 0) {
        await repo.deleteProjects(pDel);
        pDel.forEach((id) => pendingProjectDeletes.delete(id));
      }

      set({ sync: "idle", syncError: null });
    } catch (e: unknown) {
      const errMsg =
        e instanceof Error
          ? e.message
          : typeof e === "object" && e !== null && "message" in e
          ? String((e as { message: unknown }).message)
          : String(e);
      console.error("[ayolia] sync failed", e);
      set({
        sync: "error",
        syncError: `Falha ao sincronizar com o banco: ${errMsg}`,
      });
      // Agendar nova tentativa automática mantendo os itens na fila pendingItems
      retryTimer = setTimeout(() => {
        void flush(false);
      }, 5000);
      if (throwOnError) {
        throw new Error(errMsg);
      }
    }
  };

  const touchItems = (ids: string[]) => {
    ids.forEach((id) => pendingItems.add(id));
    schedule();
  };

  let initPromise: Promise<void> | null = null;

  return {
    ready: false,
    repo: null,
    currentUserId: null,
    items: {},
    trashedItems: {},
    projects: {},
    shares: {},
    drawerId: null,
    shareModalItemId: null,
    trashModalOpen: false,
    copilotOpen: false,
    copilotContext: null,
    theme: "system",
    sync: "idle",
    syncError: null,
    favorites: [],
    sidebarCollapsed: false,
    todayTaskFilter: "doing",
    focusedTaskIds: [],
    lastOpenedAt: {},

    async init(repo) {
      if (initPromise) {
        return initPromise;
      }

      initPromise = (async () => {
        try {
          const r = repo ?? new LocalRepository();
          let snap = await r.loadAll();

          if (snap.items.length === 0 && snap.projects.length === 0) {
            // Contas novas no Supabase recebem apenas a página de boas-vindas (sem dados demo de outros projetos)
            snap = r.kind === "supabase" ? buildWelcomeSeed() : buildSeed();
            await r.upsertProjects(snap.projects);
            await r.upsertItems(snap.items);
          }
          const theme = (typeof window !== "undefined" && (localStorage.getItem("nf-theme") as Theme)) || "system";
          const sidebarCollapsed =
            typeof window !== "undefined" &&
            (localStorage.getItem("ayolia_sidebar_collapsed") ?? localStorage.getItem("entusis_sidebar_collapsed")) ===
              "true";
          const rawTodayFilter =
            typeof window !== "undefined"
              ? (
                  localStorage.getItem("ayolia_today_task_filter") ??
                  localStorage.getItem("entusis_today_task_filter")
                )?.toLowerCase()
              : null;
          const todayTaskFilter: TodayTaskFilter =
            rawTodayFilter === "all" || rawTodayFilter === "doing" ? rawTodayFilter : "doing";
          let favs: string[] = [];
          try {
            const rawFavs = typeof window !== "undefined" ? localStorage.getItem("nf-favorites") : null;
            if (rawFavs) favs = JSON.parse(rawFavs);
          } catch {
            favs = [];
          }

          let legacyFocusedIds: string[] = [];
          const shouldMigrateLegacyFocus =
            typeof window !== "undefined" &&
            localStorage.getItem("ayolia_focused_migrated_v1") !== "true";
          if (shouldMigrateLegacyFocus) {
            try {
              const rawFocused = localStorage.getItem("ayolia_focused_task_ids");
              if (rawFocused) {
                const parsed = JSON.parse(rawFocused);
                if (Array.isArray(parsed)) {
                  legacyFocusedIds = parsed.filter((x): x is string => typeof x === "string");
                }
              }
            } catch {
              legacyFocusedIds = [];
            }
          }

          // Limpar localStorage legado para não re-duplicar ou sobrescrever estado do banco quando usando Supabase
          if (typeof window !== "undefined") {
            window.localStorage.removeItem("nf-archived-projects");
            if (r.kind === "supabase") {
              window.localStorage.removeItem("nodes-flows:v1");
            }
          }

          // Separa itens ativos dos itens na lixeira (Soft Delete)
          const itemsMap: Record<string, ItemNode> = {};
          const trashedMap: Record<string, ItemNode> = {};
          for (const i of snap.items) {
            if (i.deleted_at) {
              trashedMap[i.id] = i;
            } else {
              itemsMap[i.id] = i;
            }
          }
          // Se um item ativo tiver parent_id apontando para um item na lixeira, move-o para a lixeira também
          let trashPropagated = true;
          while (trashPropagated) {
            trashPropagated = false;
            for (const it of Object.values(itemsMap)) {
              if (it.parent_id && trashedMap[it.parent_id]) {
                const parentTrashTime = trashedMap[it.parent_id].deleted_at;
                trashedMap[it.id] = { ...it, deleted_at: parentTrashTime };
                delete itemsMap[it.id];
                trashPropagated = true;
              }
            }
          }
          const projectsMap = Object.fromEntries(
            snap.projects.map((p) => [
              p.id,
              {
                ...p,
                is_archived: Boolean(p.is_archived),
              },
            ])
          );
          const touchedItems: string[] = [];
          const duplicateProjectPageIdsToDelete: string[] = [];

          const parentIdsWithChildren = new Set<string>();
          for (const it of Object.values(itemsMap)) {
            if (it.parent_id) {
              parentIdsWithChildren.add(it.parent_id);
            }
          }

          const isAutoGeneratedProjectPage = (it: ItemNode) => {
            if (parentIdsWithChildren.has(it.id)) return false;
            if (Array.isArray(it.attachments) && it.attachments.length > 0) return false;
            if (Array.isArray(it.links) && it.links.length > 0) return false;
            const c = (it.content || "").trim();
            return (
              c === "" ||
              c.includes("— Visão Geral</h2><p>Página central do projeto.")
            );
          };

          for (const pr of Object.values(projectsMap)) {
            const prNameNorm = pr.name.toLowerCase().trim();
            const candidates = Object.values(itemsMap).filter(
              (it) =>
                it.type === "PAGE" &&
                !it.parent_id &&
                it.default_view !== "CANVAS" &&
                (it.project_id === pr.id ||
                  (!it.project_id && it.title.toLowerCase().trim() === prNameNorm))
            );

            if (candidates.length > 0) {
              candidates.sort((a, b) => {
                const aAuto = isAutoGeneratedProjectPage(a);
                const bAuto = isAutoGeneratedProjectPage(b);
                if (aAuto !== bAuto) return aAuto ? 1 : -1;
                return (a.created_at || "").localeCompare(b.created_at || "");
              });

              const canonical = candidates[0];
              pr.page_id = canonical.id;

              let mutated = false;
              if (canonical.project_id !== pr.id) {
                canonical.project_id = pr.id;
                mutated = true;
              }
              if (
                canonical.title !== pr.name &&
                (canonical.title.toLowerCase() === "novo projeto" ||
                  canonical.title.toLowerCase() === "sem título")
              ) {
                canonical.title = pr.name;
                if (canonical.content && canonical.content.includes("<h2>Novo projeto — Visão Geral</h2>")) {
                  canonical.content = canonical.content.replace(
                    "<h2>Novo projeto — Visão Geral</h2>",
                    `<h2>${pr.name} — Visão Geral</h2>`
                  );
                }
                mutated = true;
              }
              if (mutated) {
                touchedItems.push(canonical.id);
              }

              for (let i = 1; i < candidates.length; i++) {
                const dup = candidates[i];
                if (isAutoGeneratedProjectPage(dup)) {
                  delete itemsMap[dup.id];
                  duplicateProjectPageIdsToDelete.push(dup.id);
                }
              }

              // Migração Não-Destrutiva: garante que o projeto existente possua o ramo "📋 Kanban" e os 4 sub-nós de status sem mover nem apagar nós preexistentes
              const kanbanTouched = injectKanbanBranchIntoMap(
                itemsMap,
                pr,
                canonical,
                snap.currentUserId
              );
              touchedItems.push(...kanbanTouched);
            } else if (!pr.page_id || !itemsMap[pr.page_id]) {
              const page = newItem({
                title: pr.name,
                type: "PAGE",
                icon: pr.icon || "📁",
                project_id: pr.id,
                parent_id: null,
                content: `<h2>${pr.name} — Visão Geral</h2><p>Página central do projeto. Aqui você encontra objetivos estratégicos, notas, arquivos e o quadro de tarefas.</p>`,
              });
              itemsMap[page.id] = page;
              pr.page_id = page.id;
              touchedItems.push(page.id);

              const kanbanTouched = injectKanbanBranchIntoMap(
                itemsMap,
                pr,
                page,
                snap.currentUserId
              );
              touchedItems.push(...kanbanTouched);
            }
          }

          if (duplicateProjectPageIdsToDelete.length > 0) {
            console.info(
              `[ayolia] Removendo ${duplicateProjectPageIdsToDelete.length} páginas raízes de projetos duplicadas...`
            );
            try {
              await r.deleteItems(duplicateProjectPageIdsToDelete);
            } catch (cleanupErr) {
              console.error("[ayolia] Erro ao limpar páginas duplicadas:", cleanupErr);
            }
          }

          const sharesMap = Object.fromEntries((snap.shares ?? []).map((sh) => [sh.id, sh]));
          const storedLastOpened = loadLastOpenedAt();
          const existingLastOpened = get().lastOpenedAt;
          const mergedLastOpened: Record<string, number> = { ...storedLastOpened };
          for (const [id, ts] of Object.entries(existingLastOpened)) {
            mergedLastOpened[id] = Math.max(mergedLastOpened[id] ?? 0, ts);
          }

          // Migração única de tarefas "Em foco" legadas (localStorage -> is_focused persistido no banco)
          if (shouldMigrateLegacyFocus && typeof window !== "undefined") {
            for (const fid of legacyFocusedIds) {
              const target = itemsMap[fid];
              if (target && !target.is_focused) {
                itemsMap[fid] = {
                  ...target,
                  is_focused: true,
                  updated_at: new Date().toISOString(),
                };
                touchedItems.push(fid);
              }
            }
            try {
              localStorage.setItem("ayolia_focused_migrated_v1", "true");
              localStorage.removeItem("ayolia_focused_task_ids");
            } catch {
              // ignore storage errors
            }
          }

          set({
            repo: r,
            currentUserId: snap.currentUserId ?? null,
            ready: true,
            theme,
            sidebarCollapsed,
            todayTaskFilter,
            focusedTaskIds: extractFocusedIds(itemsMap),
            favorites: favs,
            items: itemsMap,
            trashedItems: trashedMap,
            projects: projectsMap,
            shares: sharesMap,
            lastOpenedAt: mergedLastOpened,
          });

          if (touchedItems.length > 0) touchItems(touchedItems);

          // Expurga itens da lixeira que já ultrapassaram 7 dias de retenção
          get().purgeExpiredTrash();

          // Executa verificação automática de tarefas recorrentes na hidratação inicial
          get().checkRecurringTasks();

          if (typeof window !== "undefined" && !unloadFlushRegistered) {
            unloadFlushRegistered = true;
            const flushOnLeave = () => {
              if (
                pendingItems.size > 0 ||
                pendingItemDeletes.size > 0 ||
                pendingProjects.size > 0 ||
                pendingProjectDeletes.size > 0
              ) {
                void get().flushNow();
              }
            };
            window.addEventListener("pagehide", flushOnLeave);
            document.addEventListener("visibilitychange", () => {
              if (document.visibilityState === "hidden") flushOnLeave();
            });
          }
        } finally {
          initPromise = null;
        }
      })();

      return initPromise;
    },

    markItemOpened(id) {
      if (!id) return;
      const { items, lastOpenedAt } = get();
      const target = items[id];
      if (!target) return;

      const idsToMark: string[] = [id];
      const visited = new Set<string>([id]);
      let cur: ItemNode | undefined = target;

      // Walk up parent/submap scope so opening a subpage or submap also bumps its root page
      while (cur && visited.size < 100) {
        const nextParentId: string | null = cur.parent_id ?? cur.scope_node_id ?? null;
        if (!nextParentId || visited.has(nextParentId) || !items[nextParentId]) break;
        visited.add(nextParentId);
        idsToMark.push(nextParentId);
        cur = items[nextParentId];
      }

      const now = Date.now();
      let maxKnown = 0;
      for (const v of Object.values(lastOpenedAt)) {
        if (v > maxKnown) maxKnown = v;
      }

      const alreadyTop = idsToMark.every(
        (targetId) =>
          (lastOpenedAt[targetId] ?? 0) >= maxKnown &&
          now - (lastOpenedAt[targetId] ?? 0) < 500
      );
      if (alreadyTop && maxKnown > 0) return;

      const nextTs = now > maxKnown ? now : maxKnown - now < 5000 ? maxKnown + 1 : now;
      const next = { ...lastOpenedAt };
      for (const targetId of idsToMark) {
        next[targetId] = nextTs;
      }
      saveLastOpenedAt(next);
      set({ lastOpenedAt: next });
    },

    ensureProjectKanbanBranch(projectId) {
      const { items, projects, currentUserId } = get();
      const pr = projects[projectId];
      if (!pr) return;
      const rootPage =
        (pr.page_id && items[pr.page_id]) ||
        Object.values(items).find(
          (i) => i.project_id === projectId && i.type === "PAGE" && !i.parent_id
        );
      if (!rootPage) return;
      const nextItems = { ...items };
      const touched = injectKanbanBranchIntoMap(nextItems, pr, { ...rootPage }, currentUserId);
      if (touched.length > 0) {
        set({ items: nextItems });
        touchItems(touched);
      }
    },

    checkRecurringTasks() {
      const { items, projects } = get();
      const now = new Date();
      const year = now.getFullYear();
      const month = now.getMonth();
      const dayOfMonth = now.getDate();
      const dayOfWeek = now.getDay();
      const todayKey = `${year}-${String(month + 1).padStart(2, "0")}-${String(dayOfMonth).padStart(2, "0")}`;
      const daysInCurrentMonth = new Date(year, month + 1, 0).getDate();
      const nowIso = now.toISOString();

      const patches: { id: string; patch: Partial<ItemNode> }[] = [];

      for (const it of Object.values(items)) {
        if (!it.is_recurring || !it.recurrence_type) continue;
        // Ignorar tarefas cujo projeto esteja arquivado
        if (it.project_id && projects[it.project_id]?.is_archived) continue;

        let matchesToday = false;
        if (it.recurrence_type === "monthly" && typeof it.recurrence_day_of_month === "number") {
          const targetDay = Math.min(Math.max(1, it.recurrence_day_of_month), daysInCurrentMonth);
          matchesToday = dayOfMonth === targetDay;
        } else if (it.recurrence_type === "weekly" && typeof it.recurrence_day_of_week === "number") {
          matchesToday = dayOfWeek === it.recurrence_day_of_week;
        }

        if (!matchesToday) continue;

        // Verifica se last_recurred_at já corresponde à data local de hoje (YYYY-MM-DD)
        if (it.last_recurred_at) {
          const lastDate = new Date(it.last_recurred_at);
          if (!Number.isNaN(lastDate.getTime())) {
            const lastKey = `${lastDate.getFullYear()}-${String(lastDate.getMonth() + 1).padStart(2, "0")}-${String(lastDate.getDate()).padStart(2, "0")}`;
            if (lastKey === todayKey) continue;
          } else if (it.last_recurred_at.slice(0, 10) === todayKey) {
            continue;
          }
        }

        if (it.status !== "DOING") {
          patches.push({
            id: it.id,
            patch: {
              status: "DOING",
              is_today: true,
              last_recurred_at: nowIso,
            },
          });
        } else {
          // Mesmo já estando em DOING, registra last_recurred_at hoje para evitar re-disparo se for concluída mais tarde no mesmo dia
          patches.push({
            id: it.id,
            patch: {
              last_recurred_at: nowIso,
            },
          });
        }
      }

      if (patches.length > 0) {
        get().updateItems(patches);
      }
      return patches.length;
    },

    createItem(p) {
      const state = get();
      let resolvedParentId = p.parent_id ?? null;
      let resolvedStatus = p.status ?? null;
      let resolvedProjectId = p.project_id ?? null;
      let resolvedCanvas = p.canvas ?? null;

      // Se o pai for um dos nós de status do Kanban (ex: criado direto no mapa mental em "A Fazer"), herda o status automaticamente
      if (resolvedParentId && state.items[resolvedParentId]) {
        const parentNode = state.items[resolvedParentId];
        const statusFromParent = getKanbanStatusForNode(state.items, resolvedParentId);
        if (statusFromParent && !resolvedStatus) {
          resolvedStatus = statusFromParent;
        }
        if (!resolvedProjectId && parentNode.project_id) {
          resolvedProjectId = parentNode.project_id;
        }
      }

      // Se foi criada pelo Kanban com um status e um projeto (e sem pai específico de outro ramo), vincula como filha do nó de status correspondente em "📋 Kanban"
      if (resolvedStatus && resolvedProjectId) {
        const proj = state.projects[resolvedProjectId];
        const projRootId =
          proj?.page_id ??
          Object.values(state.items).find(
            (i) => i.project_id === resolvedProjectId && i.type === "PAGE" && !i.parent_id
          )?.id ??
          null;

        if (!resolvedParentId || resolvedParentId === projRootId) {
          let statusNode = findProjectKanbanStatusNode(
            state.items,
            resolvedProjectId,
            resolvedStatus,
            projRootId
          );
          if (!statusNode) {
            get().ensureProjectKanbanBranch(resolvedProjectId);
            statusNode = findProjectKanbanStatusNode(
              get().items,
              resolvedProjectId,
              resolvedStatus,
              projRootId
            );
          }
          if (statusNode) {
            let destinationParent = statusNode;

            if (resolvedStatus === "DONE") {
              const weekLabel = getWeekBucketTitle(new Date());
              const currentItems = get().items;
              let weekNode =
                Object.values(currentItems).find(
                  (it) =>
                    it.parent_id === statusNode.id &&
                    it.status === null &&
                    it.title.trim().toLowerCase() === weekLabel.toLowerCase()
                ) ?? null;

              if (!weekNode) {
                const doneChildren = Object.values(currentItems).filter(
                  (i) => i.parent_id === statusNode.id
                );
                const maxDoneOrder = doneChildren.reduce((m, c) => Math.max(m, c.sort_order), -10);
                const placedDoneChildren = doneChildren.filter((c) => c.canvas);
                const weekX = (statusNode.canvas?.x ?? 540) + 260;
                const weekY =
                  placedDoneChildren.length > 0
                    ? Math.max(...placedDoneChildren.map((c) => c.canvas?.y ?? 0)) + 76
                    : statusNode.canvas?.y ?? 0;

                weekNode = newItem({
                  title: weekLabel,
                  icon: "🗓️",
                  type: "MINDMAP_NODE",
                  parent_id: statusNode.id,
                  project_id: resolvedProjectId,
                  status: null,
                  sort_order: maxDoneOrder + 10,
                  ...(state.currentUserId ? { user_id: state.currentUserId } : {}),
                  canvas: {
                    x: weekX,
                    y: weekY,
                    color: statusNode.canvas?.color ?? "#2dd4bf",
                  },
                });
                set((s) => ({ items: { ...s.items, [weekNode!.id]: weekNode! } }));
                touchItems([weekNode.id]);
              }
              destinationParent = weekNode;
            }

            resolvedParentId = destinationParent.id;
            if (!resolvedCanvas && destinationParent.canvas) {
              const destChildren = Object.values(get().items).filter(
                (i) => i.parent_id === destinationParent.id && i.canvas
              );
              const baseX = (destinationParent.canvas.x ?? 540) + 260;
              const baseY =
                destChildren.length > 0
                  ? Math.max(...destChildren.map((c) => c.canvas?.y ?? 0)) + 68
                  : destinationParent.canvas.y ?? 0;
              resolvedCanvas = {
                x: baseX,
                y: baseY,
                color: destinationParent.canvas.color ?? proj?.color ?? "#38bdf8",
              };
            }
          }
        }
      }

      const siblings = Object.values(state.items).filter((i) => i.parent_id === resolvedParentId);
      const maxOrder = siblings.reduce((m, s) => Math.max(m, s.sort_order), -1);
      const inheritedUserId =
        (resolvedParentId && state.items[resolvedParentId]?.user_id) ||
        state.currentUserId ||
        undefined;
      const it = newItem({
        sort_order: maxOrder + 1,
        ...(inheritedUserId ? { user_id: inheritedUserId } : {}),
        ...(resolvedStatus === "DONE" ? { completed_at: new Date().toISOString() } : {}),
        ...p,
        parent_id: resolvedParentId,
        status: resolvedStatus,
        project_id: resolvedProjectId,
        canvas: resolvedCanvas,
      });
      set((s) => {
        const nextItems = { ...s.items, [it.id]: it };
        return it.is_focused
          ? { items: nextItems, focusedTaskIds: extractFocusedIds(nextItems) }
          : { items: nextItems };
      });
      touchItems([it.id]);
      return it;
    },

    async addItems(newItems) {
      if (!newItems || newItems.length === 0) return;
      const next = { ...get().items };
      for (const it of newItems) {
        next[it.id] = it;
        pendingItems.add(it.id);
      }
      set({ items: next, focusedTaskIds: extractFocusedIds(next) });
      await flush(true);
    },

    async flushNow() {
      await flush(false);
    },

    clearSyncError() {
      set({ syncError: null });
    },

    updateItem(id, patch) {
      get().updateItems([{ id, patch }]);
    },

    updateItems(patches) {
      const nowDate = new Date();
      const t = nowDate.toISOString();
      const { projects } = get();
      const projectUpdates: { id: string; name: string }[] = [];
      const extraTouchedIds: string[] = [];

      set((s) => {
        const items = { ...s.items };
        let focusChanged = false;
        for (const { id, patch } of patches) {
          const cur = items[id];
          if (!cur) continue;
          const nextPatch: Partial<ItemNode> = { ...patch };
          const patchKeys = Object.keys(patch);
          const isFocusOnlyPatch =
            patchKeys.length > 0 && patchKeys.every((k) => k === "is_focused");

          if (
            nextPatch.is_focused !== undefined &&
            Boolean(nextPatch.is_focused) !== Boolean(cur.is_focused)
          ) {
            focusChanged = true;
          }

          if (isFocusOnlyPatch) {
            const prevSortTs = cur.canvas?.last_non_focus_updated_at ?? cur.updated_at;
            nextPatch.canvas = {
              ...(cur.canvas ?? { x: 0, y: 0 }),
              last_non_focus_updated_at: prevSortTs,
            };
          } else {
            const baseCanvas = nextPatch.canvas !== undefined ? nextPatch.canvas : cur.canvas;
            if (baseCanvas?.last_non_focus_updated_at) {
              const { last_non_focus_updated_at: _dropSortTs, ...restCanvas } = baseCanvas;
              nextPatch.canvas =
                Object.keys(restCanvas).length > 0 ? (restCanvas as ItemNode["canvas"]) : null;
            }
          }

          // 1. Registro de completed_at exclusivamente no evento de transição de status
          if (nextPatch.status !== undefined && nextPatch.status !== cur.status) {
            if (nextPatch.status === "DONE") {
              nextPatch.completed_at = t;
            } else if (cur.status === "DONE") {
              nextPatch.completed_at = null;
            }
          }

          // 2. Sincronização Bidirecional Kanban -> Mapa Mental + Agrupamento Temporal em "Concluído":
          const isOrphanOrProjectRootTask =
            Boolean(cur.project_id) &&
            (!cur.parent_id || cur.parent_id === s.projects[cur.project_id!]?.page_id);
          if (
            nextPatch.status !== undefined &&
            nextPatch.status !== null &&
            nextPatch.status !== cur.status &&
            nextPatch.parent_id === undefined &&
            (isChildOfKanbanStatusNode(items, cur) || isOrphanOrProjectRootTask)
          ) {
            const currentParent = cur.parent_id ? items[cur.parent_id] : null;
            // Se currentParent for um sub-nó de semana sob "Concluído", sobe mais um nível para achar o ramo "📋 Kanban"
            const currentStatusParent =
              currentParent &&
              statusFromKanbanNodeTitle(currentParent.title) === null &&
              currentParent.parent_id &&
              items[currentParent.parent_id]
                ? items[currentParent.parent_id]
                : currentParent;
            const kanbanBranchId = currentStatusParent?.parent_id ?? null;
            const targetProjectId =
              nextPatch.project_id !== undefined ? nextPatch.project_id : cur.project_id;

            let targetStatusNode: ItemNode | null = null;
            // Se continuou no mesmo projeto e mesmo ramo Kanban, busca o irmão correspondente ao novo status
            if (
              kanbanBranchId &&
              (nextPatch.project_id === undefined || nextPatch.project_id === cur.project_id)
            ) {
              targetStatusNode =
                Object.values(items).find(
                  (it) =>
                    it.parent_id === kanbanBranchId &&
                    statusFromKanbanNodeTitle(it.title) === nextPatch.status
                ) ?? null;
            }
            // Fallback ou mudança de raia de projeto: busca pelo projeto de destino
            if (!targetStatusNode && targetProjectId) {
              const targetProj = s.projects[targetProjectId];
              targetStatusNode = findProjectKanbanStatusNode(
                items,
                targetProjectId,
                nextPatch.status,
                targetProj?.page_id
              );
            }

            if (targetStatusNode) {
              let destinationParentNode = targetStatusNode;

              // Se a transição for para "Concluído" (DONE), agrupa sob o sub-nó da semana atual (ex: "11-Semana 2")
              if (nextPatch.status === "DONE") {
                const weekLabel = getWeekBucketTitle(nowDate);
                let weekNode =
                  Object.values(items).find(
                    (it) =>
                      it.parent_id === targetStatusNode!.id &&
                      it.status === null &&
                      it.title.trim().toLowerCase() === weekLabel.toLowerCase()
                  ) ?? null;

                if (!weekNode) {
                  const doneChildren = Object.values(items).filter(
                    (i) => i.parent_id === targetStatusNode!.id
                  );
                  const maxDoneOrder = doneChildren.reduce((m, c) => Math.max(m, c.sort_order), -10);
                  const placedDoneChildren = doneChildren.filter((c) => c.canvas);
                  const weekX = (targetStatusNode.canvas?.x ?? 540) + 260;
                  const weekY =
                    placedDoneChildren.length > 0
                      ? Math.max(...placedDoneChildren.map((c) => c.canvas?.y ?? 0)) + 76
                      : targetStatusNode.canvas?.y ?? 0;

                  weekNode = newItem({
                    title: weekLabel,
                    icon: "🗓️",
                    type: "MINDMAP_NODE",
                    parent_id: targetStatusNode.id,
                    project_id: targetProjectId ?? targetStatusNode.project_id,
                    status: null,
                    sort_order: maxDoneOrder + 10,
                    ...(cur.user_id || s.currentUserId
                      ? { user_id: cur.user_id ?? s.currentUserId ?? undefined }
                      : {}),
                    canvas: {
                      x: weekX,
                      y: weekY,
                      color: targetStatusNode.canvas?.color ?? "#2dd4bf",
                    },
                  });
                  items[weekNode.id] = weekNode;
                  extraTouchedIds.push(weekNode.id);
                }

                destinationParentNode = weekNode;
              }

              if (destinationParentNode.id !== cur.parent_id) {
                const targetSiblings = Object.values(items).filter(
                  (i) => i.parent_id === destinationParentNode.id && i.id !== id
                );
                const maxOrder = targetSiblings.reduce((m, sib) => Math.max(m, sib.sort_order), -10);
                nextPatch.parent_id = destinationParentNode.id;
                nextPatch.sort_order = maxOrder + 10;

                if (destinationParentNode.canvas) {
                  const placedSiblings = targetSiblings.filter((sib) => sib.canvas);
                  const nextX = (destinationParentNode.canvas.x ?? 540) + 260;
                  const nextY =
                    placedSiblings.length > 0
                      ? Math.max(...placedSiblings.map((sib) => sib.canvas?.y ?? 0)) + 68
                      : destinationParentNode.canvas.y ?? 0;
                  nextPatch.canvas = {
                    ...(cur.canvas ?? {}),
                    x: nextX,
                    y: nextY,
                    color: destinationParentNode.canvas.color ?? cur.canvas?.color ?? null,
                  };
                }
              }
            }
          }

          items[id] = { ...cur, ...nextPatch, updated_at: t };
          if (nextPatch.title) {
            const it = items[id];
            const proj = Object.values(projects).find(
              (p) => p.page_id === id || (it && it.project_id === p.id && it.type === "PAGE" && !it.parent_id)
            );
            if (proj && proj.name !== nextPatch.title) {
              projectUpdates.push({ id: proj.id, name: nextPatch.title });
            }
          }
        }
        return focusChanged
          ? { items, focusedTaskIds: extractFocusedIds(items) }
          : { items };
      });
      for (const pu of projectUpdates) {
        get().updateProject(pu.id, { name: pu.name });
      }
      touchItems([...patches.map((p) => p.id), ...extraTouchedIds]);
    },

    deleteItem(id) {
      const { items, trashedItems } = get();
      if (!items[id]) return;
      const nowIso = new Date().toISOString();
      const toTrash = new Set<string>([id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const it of Object.values(items)) {
          if (
            ((it.parent_id && toTrash.has(it.parent_id)) ||
              (it.scope_node_id && toTrash.has(it.scope_node_id))) &&
            !toTrash.has(it.id)
          ) {
            toTrash.add(it.id);
            grew = true;
          }
        }
      }
      const nextItems = { ...items };
      const nextTrashed = { ...trashedItems };
      toTrash.forEach((d) => {
        const target = nextItems[d];
        if (target) {
          nextTrashed[d] = {
            ...target,
            deleted_at: nowIso,
            updated_at: nowIso,
            canvas: target.canvas
              ? { ...target.canvas, deleted_at: nowIso }
              : { x: 0, y: 0, deleted_at: nowIso },
          };
          delete nextItems[d];
        }
      });

      set((s) => ({
        items: nextItems,
        trashedItems: nextTrashed,
        focusedTaskIds: extractFocusedIds(nextItems),
        drawerId: s.drawerId && toTrash.has(s.drawerId) ? null : s.drawerId,
      }));
      touchItems([...toTrash]);
    },

    restoreItem(id) {
      const { items, trashedItems } = get();
      const rootTarget = trashedItems[id];
      if (!rootTarget) return;
      const nowIso = new Date().toISOString();

      const toRestore = new Set<string>([id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const it of Object.values(trashedItems)) {
          if (
            ((it.parent_id && toRestore.has(it.parent_id)) ||
              (it.scope_node_id && toRestore.has(it.scope_node_id))) &&
            !toRestore.has(it.id)
          ) {
            toRestore.add(it.id);
            grew = true;
          }
        }
      }

      const nextItems = { ...items };
      const nextTrashed = { ...trashedItems };

      toRestore.forEach((rId) => {
        const target = nextTrashed[rId];
        if (!target) return;
        // Se o pai deste nó raiz restaurado ainda estiver na lixeira ou não existir mais, restaura na raiz (parent_id = null)
        const parentStillMissing =
          rId === id && target.parent_id && !nextItems[target.parent_id] && !toRestore.has(target.parent_id);
        let cleanedCanvas = target.canvas ? { ...target.canvas } : null;
        if (cleanedCanvas && "deleted_at" in cleanedCanvas) {
          delete cleanedCanvas.deleted_at;
        }
        nextItems[rId] = {
          ...target,
          parent_id: parentStillMissing ? null : target.parent_id,
          deleted_at: null,
          updated_at: nowIso,
          canvas: cleanedCanvas,
        };
        delete nextTrashed[rId];
      });

      set({
        items: nextItems,
        trashedItems: nextTrashed,
        focusedTaskIds: extractFocusedIds(nextItems),
      });
      touchItems([...toRestore]);
    },

    permanentlyDeleteItem(id) {
      const { items, trashedItems } = get();
      const allKnown = { ...items, ...trashedItems };
      if (!allKnown[id]) return;

      const toDelete = new Set<string>([id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const it of Object.values(allKnown)) {
          if (
            ((it.parent_id && toDelete.has(it.parent_id)) ||
              (it.scope_node_id && toDelete.has(it.scope_node_id))) &&
            !toDelete.has(it.id)
          ) {
            toDelete.add(it.id);
            grew = true;
          }
        }
      }

      const nextItems = { ...items };
      const nextTrashed = { ...trashedItems };
      const relinked: string[] = [];

      toDelete.forEach((d) => {
        delete nextItems[d];
        delete nextTrashed[d];
      });

      for (const it of Object.values(nextItems)) {
        if (it.links.some((l) => toDelete.has(l))) {
          nextItems[it.id] = { ...it, links: it.links.filter((l) => !toDelete.has(l)) };
          relinked.push(it.id);
        }
      }

      set((s) => ({
        items: nextItems,
        trashedItems: nextTrashed,
        focusedTaskIds: extractFocusedIds(nextItems),
        drawerId: s.drawerId && toDelete.has(s.drawerId) ? null : s.drawerId,
      }));

      toDelete.forEach((d) => {
        pendingItems.delete(d);
        pendingItemDeletes.add(d);
      });
      if (relinked.length > 0) touchItems(relinked);
      else schedule();
    },

    emptyTrash() {
      const { trashedItems } = get();
      const ids = Object.keys(trashedItems);
      if (ids.length === 0) return;
      for (const id of ids) {
        pendingItems.delete(id);
        pendingItemDeletes.add(id);
      }
      set({ trashedItems: {} });
      schedule();
    },

    purgeExpiredTrash() {
      const { trashedItems } = get();
      const nowMs = Date.now();
      const expiredIds: string[] = [];

      for (const it of Object.values(trashedItems)) {
        if (!it.deleted_at) continue;
        const deletedMs = new Date(it.deleted_at).getTime();
        if (!Number.isNaN(deletedMs) && nowMs - deletedMs > TRASH_RETENTION_MS) {
          expiredIds.push(it.id);
        }
      }

      if (expiredIds.length === 0) return 0;

      const nextTrashed = { ...trashedItems };
      for (const id of expiredIds) {
        delete nextTrashed[id];
        pendingItems.delete(id);
        pendingItemDeletes.add(id);
      }
      set({ trashedItems: nextTrashed });
      schedule();
      return expiredIds.length;
    },

    duplicateItem(id) {
      const { items } = get();
      const orig = items[id];
      if (!orig) return null;
      const clone = get().createItem({
        ...orig,
        title: `${orig.title || "Sem título"} (cópia)`,
        sort_order: orig.sort_order + 0.5,
      });
      return clone;
    },

    moveItem(id, parentId) {
      const { items } = get();
      const cur = items[id];
      if (!cur) return;
      // Prevent cycles: target cannot be a descendant of id.
      let p = parentId;
      while (p) {
        if (p === id) return;
        p = items[p]?.parent_id ?? null;
      }
      const matchedStatus = getKanbanStatusForNode(items, parentId);
      const targetParent = parentId ? items[parentId] : null;

      // Se o usuário soltar uma tarefa diretamente sobre o nó "Concluído" no Mapa Mental (e ela ainda não estava concluída),
      // cria/reutiliza o sub-nó da semana atual sob "Concluído"
      if (
        matchedStatus === "DONE" &&
        targetParent &&
        statusFromKanbanNodeTitle(targetParent.title) === "DONE" &&
        cur.status !== "DONE"
      ) {
        const weekLabel = getWeekBucketTitle(new Date());
        let weekNode =
          Object.values(items).find(
            (it) =>
              it.parent_id === targetParent.id &&
              it.status === null &&
              it.title.trim().toLowerCase() === weekLabel.toLowerCase()
          ) ?? null;

        if (!weekNode) {
          const doneChildren = Object.values(items).filter((i) => i.parent_id === targetParent.id);
          const maxDoneOrder = doneChildren.reduce((m, c) => Math.max(m, c.sort_order), -10);
          const placedDoneChildren = doneChildren.filter((c) => c.canvas);
          const weekX = (targetParent.canvas?.x ?? 540) + 260;
          const weekY =
            placedDoneChildren.length > 0
              ? Math.max(...placedDoneChildren.map((c) => c.canvas?.y ?? 0)) + 76
              : targetParent.canvas?.y ?? 0;

          weekNode = get().createItem({
            title: weekLabel,
            icon: "🗓️",
            type: "MINDMAP_NODE",
            parent_id: targetParent.id,
            project_id: targetParent.project_id ?? cur.project_id,
            status: null,
            sort_order: maxDoneOrder + 10,
            canvas: {
              x: weekX,
              y: weekY,
              color: targetParent.canvas?.color ?? "#2dd4bf",
            },
          });
        }

        const freshItems = get().items;
        const weekSiblings = Object.values(freshItems).filter((i) => i.parent_id === weekNode!.id);
        const maxWeekOrder = weekSiblings.reduce((m, s) => Math.max(m, s.sort_order), -1);
        get().updateItem(id, {
          parent_id: weekNode.id,
          sort_order: maxWeekOrder + 1,
          status: "DONE",
          ...(targetParent.project_id ? { project_id: targetParent.project_id } : {}),
        });
        return;
      }

      const siblings = Object.values(items).filter((i) => i.parent_id === parentId);
      const maxOrder = siblings.reduce((m, s) => Math.max(m, s.sort_order), -1);
      get().updateItem(id, {
        parent_id: parentId,
        sort_order: maxOrder + 1,
        ...(matchedStatus ? { status: matchedStatus } : {}),
        ...(matchedStatus && targetParent?.project_id ? { project_id: targetParent.project_id } : {}),
      });
    },

    toggleLink(a, b) {
      if (a === b) return;
      const { items } = get();
      const A = items[a];
      if (!A) return;
      const has = A.links.includes(b);
      get().updateItem(a, { links: has ? A.links.filter((l) => l !== b) : [...A.links, b] });
    },

    createProject(p) {
      const n = Object.keys(get().projects).length;
      const id = crypto.randomUUID();
      const color = p.color || ["#8b7bff", "#2dd4bf", "#f472b6", "#facc15", "#38bdf8", "#fb923c"][n % 6];
      const name = p.name || "Novo projeto";
      const icon = p.icon ?? null;

      // Cria a Página Central do Projeto automaticamente
      const page = get().createItem({
        title: name,
        type: "PAGE",
        icon: icon || "📁",
        project_id: id,
        parent_id: null,
        content: `<h2>${name} — Visão Geral</h2><p>Página central do projeto. Use este espaço para anotações, objetivos estratégicos, anexos e o quadro de tarefas.</p>`,
      });

      const existingOrders = Object.values(get().projects)
        .map((prItem) => prItem.sort_order)
        .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      const nextSortOrder = existingOrders.length > 0 ? Math.max(...existingOrders) + 1 : null;

      const pr: Project = {
        id,
        name,
        color,
        icon,
        sort_order: nextSortOrder,
        created_at: new Date().toISOString(),
        page_id: page.id,
        is_archived: false,
        ...p,
      };
      set((s) => ({
        projects: { ...s.projects, [pr.id]: pr },
      }));
      pendingProjects.add(pr.id);
      // Cria automaticamente o ramo "📋 Kanban" e os 4 sub-nós de status para o novo projeto
      get().ensureProjectKanbanBranch(pr.id);
      schedule();
      return pr;
    },

    updateProject(id, patch) {
      const cur = get().projects[id];
      if (!cur) return;
      set((s) => ({
        projects: { ...s.projects, [id]: { ...s.projects[id], ...patch } },
      }));
      if (patch.name) {
        const { items } = get();
        const page =
          (cur.page_id ? items[cur.page_id] : null) ||
          Object.values(items).find(
            (i) => i.project_id === id && i.type === "PAGE" && !i.parent_id
          );
        if (page && page.title !== patch.name) {
          let content = page.content;
          if (cur.name && content && content.includes(`<h2>${cur.name} — Visão Geral</h2>`)) {
            content = content.replace(`<h2>${cur.name} — Visão Geral</h2>`, `<h2>${patch.name} — Visão Geral</h2>`);
          } else if (content && content.includes("<h2>Novo projeto — Visão Geral</h2>")) {
            content = content.replace("<h2>Novo projeto — Visão Geral</h2>", `<h2>${patch.name} — Visão Geral</h2>`);
          }
          get().updateItem(page.id, { title: patch.name, content });
        }
      }
      pendingProjects.add(id);
      schedule();
    },

    reorderProjects(orderedIds) {
      if (!orderedIds.length) return;
      const { projects } = get();
      const nextProjects = { ...projects };
      const changedIds: string[] = [];

      orderedIds.forEach((id, index) => {
        const cur = nextProjects[id];
        if (!cur) return;
        if (cur.sort_order !== index) {
          nextProjects[id] = { ...cur, sort_order: index };
          changedIds.push(id);
        }
      });

      if (changedIds.length === 0) return;

      set({ projects: nextProjects });
      for (const id of changedIds) {
        pendingProjects.add(id);
      }
      schedule();
    },

    async toggleProjectArchived(id) {
      const cur = get().projects[id];
      if (!cur) return false;
      const currentStatus = Boolean(cur.is_archived);
      const nextStatus = !currentStatus;

      // Atualização otimista imediata na UI
      set((s) => ({
        projects: {
          ...s.projects,
          [id]: { ...s.projects[id], is_archived: nextStatus },
        },
      }));

      const { repo } = get();
      const sb = getSupabase();
      if (repo?.kind === "supabase" && isSupabaseConfigured && sb) {
        const { error } = await sb
          .from("projects")
          .update({ is_archived: nextStatus })
          .eq("id", id);

        if (error) {
          console.error("[ayolia] falha ao atualizar is_archived no Supabase:", error);
          // Reverte atualização otimista em caso de falha na requisição
          set((s) => ({
            projects: {
              ...s.projects,
              [id]: { ...s.projects[id], is_archived: currentStatus },
            },
            sync: "error",
            syncError: `Falha ao atualizar arquivamento do projeto: ${error.message}`,
          }));
          return currentStatus;
        }
        return nextStatus;
      }

      // Fallback para modo local (LocalRepository)
      pendingProjects.add(id);
      schedule();
      return nextStatus;
    },

    deleteProject(id) {
      const { projects, items, favorites } = get();
      const next = { ...projects };
      delete next[id];
      const nextFavs = favorites.filter((f) => f !== id);
      set({
        projects: next,
        favorites: nextFavs,
      });
      if (typeof window !== "undefined") {
        localStorage.setItem("nf-favorites", JSON.stringify(nextFavs));
      }
      // Remove todos os itens vinculados ao projeto ao movê-lo para a lixeira
      const affected = Object.values(items).filter((i) => i.project_id === id);
      for (const it of affected) {
        get().deleteItem(it.id);
      }
      pendingProjects.delete(id);
      pendingProjectDeletes.add(id);
      schedule();
    },

    duplicateProject(id) {
      const { projects, items } = get();
      const orig = projects[id];
      if (!orig) return null;
      const clone = get().createProject({
        name: `${orig.name} (cópia)`,
        color: orig.color,
        icon: orig.icon,
      });

      // Duplica os itens pertencentes ao projeto
      const projectItems = Object.values(items).filter((i) => i.project_id === id);
      for (const it of projectItems) {
        get().createItem({
          ...it,
          project_id: clone.id,
        });
      }
      return clone;
    },

    toggleFavorite(id) {
      const { favorites } = get();
      const next = favorites.includes(id)
        ? favorites.filter((f) => f !== id)
        : [...favorites, id];
      set({ favorites: next });
      if (typeof window !== "undefined") {
        localStorage.setItem("nf-favorites", JSON.stringify(next));
      }
    },

    openDrawer(id) {
      set({ drawerId: id });
    },

    openShareModal(id) {
      set({ shareModalItemId: id });
    },

    openTrashModal(open) {
      if (open) {
        get().purgeExpiredTrash();
      }
      set({ trashModalOpen: open });
    },

    openCopilot(open, ctx) {
      set((s) => ({
        copilotOpen: open,
        copilotContext: ctx !== undefined ? ctx : open ? s.copilotContext : null,
      }));
    },

    upsertShareLocal(share) {
      set((s) => ({
        shares: { ...s.shares, [share.id]: share },
      }));
    },

    removeShareLocal(shareId) {
      set((s) => {
        const next = { ...s.shares };
        delete next[shareId];
        return { shares: next };
      });
    },

    setTheme(t) {
      localStorage.setItem("nf-theme", t);
      document.documentElement.dataset.theme = t;
      set({ theme: t });
    },

    toggleSidebar() {
      const next = !get().sidebarCollapsed;
      if (typeof window !== "undefined") {
        localStorage.setItem("ayolia_sidebar_collapsed", String(next));
        localStorage.setItem("entusis_sidebar_collapsed", String(next));
      }
      set({ sidebarCollapsed: next });
    },

    setSidebarCollapsed(collapsed) {
      if (typeof window !== "undefined") {
        localStorage.setItem("ayolia_sidebar_collapsed", String(collapsed));
        localStorage.setItem("entusis_sidebar_collapsed", String(collapsed));
      }
      set({ sidebarCollapsed: collapsed });
    },

    setTodayTaskFilter(filter) {
      const normalized: TodayTaskFilter = filter === "all" ? "all" : "doing";
      if (typeof window !== "undefined") {
        localStorage.setItem("ayolia_today_task_filter", normalized);
        localStorage.setItem("entusis_today_task_filter", normalized);
      }
      set({ todayTaskFilter: normalized });
    },

    toggleTaskFocus(id) {
      const cur = get().items[id];
      if (!cur) return;
      get().updateItem(id, { is_focused: !Boolean(cur.is_focused) });
    },

    clearFocusedTasks() {
      const focused = Object.values(get().items).filter((it) => Boolean(it.is_focused));
      if (focused.length > 0) {
        get().updateItems(focused.map((it) => ({ id: it.id, patch: { is_focused: false } })));
      } else {
        set({ focusedTaskIds: [] });
      }
      if (typeof window !== "undefined") {
        try {
          localStorage.removeItem("ayolia_focused_task_ids");
        } catch {
          // ignore storage errors
        }
      }
    },

    applyRemote(c) {
      // Ignore echoes of records we are about to write ourselves.
      if (c.table === "items") {
        if (c.kind === "delete" && c.id) {
          set((s) => {
            const items = { ...s.items };
            const trashedItems = { ...s.trashedItems };
            delete items[c.id!];
            delete trashedItems[c.id!];
            return { items, trashedItems, focusedTaskIds: extractFocusedIds(items) };
          });
        } else if (c.record && !pendingItems.has(c.record.id)) {
          const r = c.record as ItemNode;
          const cur = get().items[r.id] ?? get().trashedItems[r.id];
          if (!cur || cur.updated_at < r.updated_at) {
            set((s) => {
              const items = { ...s.items };
              const trashedItems = { ...s.trashedItems };
              if (r.deleted_at) {
                delete items[r.id];
                trashedItems[r.id] = r;
              } else {
                delete trashedItems[r.id];
                items[r.id] = r;
              }
              return { items, trashedItems, focusedTaskIds: extractFocusedIds(items) };
            });
          }
        }
      } else if (c.table === "shares") {
        if (c.kind === "delete" && c.id) {
          set((s) => {
            const shares = { ...s.shares };
            delete shares[c.id!];
            return { shares };
          });
        } else if (c.record) {
          const sh = c.record as ItemShare;
          set((s) => ({ shares: { ...s.shares, [sh.id]: sh } }));
        }
      } else {
        if (c.kind === "delete" && c.id) {
          set((s) => {
            const projects = { ...s.projects };
            delete projects[c.id!];
            return { projects };
          });
        } else if (c.record && !pendingProjects.has(c.record.id)) {
          const r = c.record as Project;
          set((s) => {
            const existing = s.projects[r.id];
            return {
              projects: {
                ...s.projects,
                [r.id]: {
                  ...existing,
                  ...r,
                  page_id: existing?.page_id ?? r.page_id,
                  is_archived: typeof r.is_archived === "boolean" ? r.is_archived : existing?.is_archived ?? false,
                },
              },
            };
          });
        }
      }
    },
  };
});

/* ---------- pure helpers (use with useMemo over `items`) ---------- */

export function compareProjects(a: Project, b: Project): number {
  const aOrder = typeof a.sort_order === "number" && Number.isFinite(a.sort_order) ? a.sort_order : null;
  const bOrder = typeof b.sort_order === "number" && Number.isFinite(b.sort_order) ? b.sort_order : null;
  if (aOrder !== null && bOrder !== null) {
    if (aOrder !== bOrder) return aOrder - bOrder;
  } else if (aOrder !== null) {
    return -1;
  } else if (bOrder !== null) {
    return 1;
  }
  const createdDiff = (a.created_at || "").localeCompare(b.created_at || "");
  if (createdDiff !== 0) return createdDiff;
  return a.name.localeCompare(b.name, "pt-BR");
}

export function sortProjects(projects: Project[]): Project[] {
  return [...projects].sort(compareProjects);
}

export function getSortedActiveProjects(projects: Record<string, Project>): Project[] {
  return Object.values(projects)
    .filter((p) => !p.is_archived)
    .sort(compareProjects);
}

export function childrenOf(items: Record<string, ItemNode>, parentId: string | null): ItemNode[] {
  return Object.values(items)
    .filter((i) => i.parent_id === parentId)
    .sort((a, b) => a.sort_order - b.sort_order);
}

export function getNonFocusUpdatedAt(
  item: Pick<ItemNode, "updated_at" | "created_at" | "canvas">
): string {
  return item.canvas?.last_non_focus_updated_at || item.updated_at || item.created_at || "";
}

export function getItemRecencyMs(
  item: Pick<ItemNode, "id" | "updated_at" | "created_at" | "canvas">,
  lastOpenedAt: Record<string, number>
): number {
  const openedMs = lastOpenedAt[item.id] ?? 0;
  const updatedMs = Date.parse(getNonFocusUpdatedAt(item)) || 0;
  return Math.max(openedMs, updatedMs);
}

export function isTaskEditedInMindMap(
  it: ItemNode,
  items: Record<string, ItemNode>
): boolean {
  if (it.default_view === "CANVAS") return true;
  if (it.canvas?.mindmap_edited_at) return true;
  if (
    (it.submap_canvas_data?.nodes?.length ?? 0) > 0 ||
    (it.canvas?.submap_canvas_data?.nodes?.length ?? 0) > 0
  ) {
    return true;
  }
  for (const child of Object.values(items)) {
    if (child.deleted_at) continue;
    if (child.scope_node_id === it.id) return true;
    if (child.parent_id === it.id && child.type === "MINDMAP_NODE") return true;
  }
  return false;
}

export function getMapSortTimestamp(m: ItemNode): string {
  if (m.type === "TASK" || m.type === "EVENT") {
    return (
      m.canvas?.mindmap_edited_at ??
      m.canvas?.last_non_focus_updated_at ??
      m.updated_at
    );
  }
  return m.canvas?.last_non_focus_updated_at ?? m.updated_at;
}

export function collectRootMindMaps(
  items: Record<string, ItemNode>,
  projects: Record<string, Project>
): { m: ItemNode; project: Project | null }[] {
  const mapById = new Map<string, { m: ItemNode; project: Project | null }>();

  // 1. Inclui os mapas raiz de todos os Projetos ativos
  for (const pr of Object.values(projects)) {
    if (pr.is_archived) continue;
    const rootItem =
      (pr.page_id ? items[pr.page_id] : null) ??
      Object.values(items).find(
        (i) =>
          !i.deleted_at &&
          !i.parent_id &&
          !i.scope_node_id &&
          i.type === "PAGE" &&
          i.project_id === pr.id
      );
    if (rootItem && !rootItem.deleted_at) {
      mapById.set(rootItem.id, { m: rootItem, project: pr });
    }
  }

  // 2. Inclui mapas mentais avulsos, páginas raiz de projetos ativos e tarefas/eventos editados no modo mapa mental
  for (const it of Object.values(items)) {
    if (it.deleted_at) continue;
    const linkedProj = it.project_id ? projects[it.project_id] ?? null : null;
    if (linkedProj?.is_archived) continue;

    if (it.type === "TASK" || it.type === "EVENT") {
      const isRootLevel = it.parent_id === null && it.scope_node_id == null;
      const editedAsMindMap =
        Boolean(it.canvas?.mindmap_edited_at) ||
        (isRootLevel && isTaskEditedInMindMap(it, items));
      if (editedAsMindMap && !mapById.has(it.id)) {
        mapById.set(it.id, { m: it, project: linkedProj });
      }
      continue;
    }

    if (it.parent_id !== null || it.scope_node_id != null) continue;
    if (it.default_view === "CANVAS" || linkedProj) {
      if (!mapById.has(it.id)) {
        mapById.set(it.id, { m: it, project: linkedProj });
      }
    }
  }

  return Array.from(mapById.values()).sort((a, b) =>
    getMapSortTimestamp(a.m) < getMapSortTimestamp(b.m) ? 1 : -1
  );
}

export function descendantsOf(items: Record<string, ItemNode>, rootId: string): ItemNode[] {
  const byParent = new Map<string, ItemNode[]>();
  for (const it of Object.values(items)) {
    if (!it.parent_id) continue;
    const arr = byParent.get(it.parent_id) ?? [];
    arr.push(it);
    byParent.set(it.parent_id, arr);
  }
  const out: ItemNode[] = [];
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    for (const c of byParent.get(id) ?? []) {
      out.push(c);
      stack.push(c.id);
    }
  }
  return out;
}

export function ancestorsOf(items: Record<string, ItemNode>, id: string): ItemNode[] {
  const out: ItemNode[] = [];
  let p = items[id]?.parent_id ?? null;
  let guard = 0;
  while (p && items[p] && guard++ < 100) {
    out.unshift(items[p]);
    p = items[p].parent_id;
  }
  return out;
}

export function isToday(iso: string | null): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
}

export function checklistProgress(html: string): { done: number; total: number } {
  const total = (html.match(/data-type="taskItem"/g) ?? []).length;
  const done = (html.match(/data-checked="true"/g) ?? []).length;
  return { done, total };
}

export function viewHref(it: Pick<ItemNode, "id" | "default_view">): string {
  if (it.default_view === "CANVAS") return `/canvas/${it.id}`;
  if (it.default_view === "BOARD") return `/board?root=${it.id}`;
  return `/page/${it.id}`;
}

export function formatRecurrenceSummary(
  it: Pick<ItemNode, "is_recurring" | "recurrence_type" | "recurrence_day_of_month" | "recurrence_day_of_week">,
): string | null {
  if (!it.is_recurring) return null;
  if (it.recurrence_type === "monthly") {
    const day = it.recurrence_day_of_month ?? 1;
    return `Tarefa recorrente: Mensal (todo dia ${day})`;
  }
  if (it.recurrence_type === "weekly") {
    const dow = typeof it.recurrence_day_of_week === "number" ? it.recurrence_day_of_week : 1;
    return `Tarefa recorrente: Semanal (${WEEKDAY_LABEL[dow] ?? "Segunda-feira"})`;
  }
  return "Tarefa recorrente";
}
