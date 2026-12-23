"use client";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { boardApi, dealsApi, pipelinesApi, type Board, type BoardColumn, type BoardDeal, type Deal, type DealFilters, type Neighbours, type Pipeline } from "./api";
import { fetchFilters } from "./filters";

// Keys start with the identity and the workspace, like Tenancy's, so a workspace or identity change drops them.
const scope = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId] as const;
const keys = {
  all: (userId: string, workspaceId: string) => [...scope(userId, workspaceId), "pipelines"] as const,
  list: (userId: string, workspaceId: string, includeArchived: boolean) =>
    [...scope(userId, workspaceId), "pipelines", { includeArchived }] as const,
  deals: (userId: string, workspaceId: string) => [...scope(userId, workspaceId), "deals"] as const,
  // Shown columns change no answer, so they are not part of the key.
  dealPage: (userId: string, workspaceId: string, { columns: _columns, ...filters }: DealFilters, viewId?: string) =>
    [...scope(userId, workspaceId), "deals", "list", filters, viewId ?? null] as const,
  deal: (userId: string, workspaceId: string, dealId: string) => [...scope(userId, workspaceId), "deals", "one", dealId] as const,
  history: (userId: string, workspaceId: string, dealId: string) =>
    [...scope(userId, workspaceId), "deals", "history", dealId] as const,
  // Under "deals", so every deal command (which invalidates the deals) also refreshes the board.
  board: (userId: string, workspaceId: string, pipelineId: string, owner: string) =>
    [...scope(userId, workspaceId), "deals", "board", pipelineId, owner] as const,
};

/**
 * The workspace's pipelines with their stages; archived ones only when asked for (settings). `enabled` is false for
 * callers without `pipelines.read`, so no request is made that would only be refused.
 */
export function usePipelines(workspaceId: string, includeArchived = false, enabled = true) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.list(identity.id, workspaceId, includeArchived),
    queryFn: ({ signal }) => pipelinesApi.list(workspaceId, includeArchived, signal),
    enabled,
  });
}

const isPipeline = (value: unknown): value is Pipeline =>
  typeof value === "object" && value !== null && "stages" in value && "version" in value;

/**
 * Every pipeline or stage command. Never optimistic. A returned pipeline replaces its cached copy at once, so the next
 * command sends the new version even before the refetch lands (a quick second move is not a false conflict); then,
 * success or failure, the pipelines are refetched, so a real conflict shows the latest stages. Deals are refetched too:
 * they carry their stage's name and archived marker.
 */
export function usePipelineCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (result) => {
      if (!isPipeline(result)) return;
      client.setQueriesData<Pipeline[]>({ queryKey: keys.all(identity.id, workspaceId) }, (list) =>
        list?.map((pipeline) => (pipeline.id === result.id ? result : pipeline)),
      );
    },
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: keys.all(identity.id, workspaceId) }),
        client.invalidateQueries({ queryKey: keys.deals(identity.id, workspaceId) }),
      ]),
  });
}

/** One numbered page of visible deals with the visible total. The previous page stays while the next loads. */
export function useDealPage(workspaceId: string, filters: DealFilters, viewId?: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.dealPage(identity.id, workspaceId, filters, viewId),
    queryFn: ({ signal }) => dealsApi.list(workspaceId, fetchFilters(filters), signal, viewId),
    placeholderData: keepPreviousData,
  });
}

export function useDeal(workspaceId: string, dealId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.deal(identity.id, workspaceId, dealId),
    queryFn: ({ signal }) => dealsApi.get(workspaceId, dealId, signal),
  });
}

/** A deal's history, oldest entry first, 50 at a time (BR-SAL-024). Loaded only when its tab is shown. */
export function useDealHistory(workspaceId: string, dealId: string, enabled: boolean) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: keys.history(identity.id, workspaceId, dealId),
    queryFn: ({ pageParam, signal }) => dealsApi.history(workspaceId, dealId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled,
  });
}

/**
 * Every deal command. Never optimistic: a returned deal is written into its detail entry at once (the next command
 * sends its new version), then the lists, the deal and its history are refetched.
 */
export function useDealCommand<I>(workspaceId: string, run: (input: I) => Promise<Deal | undefined>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (saved) => {
      if (saved) client.setQueryData(keys.deal(identity.id, workspaceId, saved.id), saved);
    },
    onSettled: () => client.invalidateQueries({ queryKey: keys.deals(identity.id, workspaceId) }),
  });
}

/** Reads the deals again after another feature changed one, such as an accepted quote that set its amount. */
export function useRefreshDeals(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: keys.deals(identity.id, workspaceId) });
}

/** One column's page after `column.nextCursor`. */
function columnPage(workspaceId: string, pipelineId: string, owner: string, column: BoardColumn, signal?: AbortSignal) {
  return boardApi
    .get(
      workspaceId,
      pipelineId,
      {
        ...(owner ? { owner } : {}),
        ...(column.category === "OPEN" ? { stageId: column.key } : { state: column.category === "WON" ? "won" : "lost" }),
        ...(column.nextCursor ? { cursor: column.nextCursor } : {}),
      },
      signal,
    )
    .then((page) => page.columns[0]);
}

/** `column` with `more` appended (cards already shown are not repeated) and the cursor after it. */
function appendPage(column: BoardColumn, more: BoardColumn): BoardColumn {
  const seen = new Set(column.deals.map((d) => d.id));
  return { ...column, deals: [...column.deals, ...more.deals.filter((d) => !seen.has(d.id))], nextCursor: more.nextCursor };
}

/**
 * A pipeline's board: every column's first page, counts and totals over visible deals. A refetch (after a move, for
 * instance) loads each column as far as the member had already shown it with "Show more", so cards never vanish from
 * under them; that bound is the member's own choice, one page at a time.
 */
export function useBoard(workspaceId: string, pipelineId: string, owner: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  const key = keys.board(identity.id, workspaceId, pipelineId, owner);
  return useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const shown = new Map((client.getQueryData<Board>(key)?.columns ?? []).map((c) => [c.key, c.deals.length]));
      const board = await boardApi.get(workspaceId, pipelineId, owner ? { owner } : {}, signal);
      const columns = await Promise.all(
        board.columns.map(async (first) => {
          let column = first;
          while (column.nextCursor && column.deals.length < (shown.get(column.key) ?? 0)) {
            const more = await columnPage(workspaceId, pipelineId, owner, column, signal);
            if (!more) break;
            column = appendPage(column, more);
          }
          return column;
        }),
      );
      return { ...board, columns };
    },
  });
}

/** Loads a column's next page and appends it to the cached board; counts and totals already cover every page. */
export function useBoardMore(workspaceId: string, pipelineId: string, owner: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  const key = keys.board(identity.id, workspaceId, pipelineId, owner);
  return useMutation({
    // A board refetch in flight would land after this page and drop it: cancel it, then refetch once the page is shown.
    onMutate: async () => {
      const refetching = client.isFetching({ queryKey: key }) > 0;
      await client.cancelQueries({ queryKey: key });
      return { refetching };
    },
    mutationFn: async (column: BoardColumn) => ({ key: column.key, more: await columnPage(workspaceId, pipelineId, owner, column) }),
    onSuccess: ({ key: columnKey, more }, _column, context) => {
      if (more) client.setQueryData<Board>(key, (board) => board && { ...board, columns: board.columns.map((c) => (c.key === columnKey ? appendPage(c, more) : c)) });
      if (context?.refetching) void client.invalidateQueries({ queryKey: key });
    },
  });
}

/** Adds or subtracts two decimal amounts exactly (cents as BigInt), for optimistic column totals. */
function shiftAmount(total: string, amount: string, sign: 1 | -1): string {
  const cents = (value: string) => {
    const [whole = "0", fraction = ""] = value.split(".");
    return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0").slice(0, 2));
  };
  const result = cents(total) + BigInt(sign) * cents(amount);
  const safe = result < 0n ? 0n : result;
  return `${safe / 100n}.${(safe % 100n).toString().padStart(2, "0")}`;
}

/** Where a card goes: the target Open column and its index in that column's loaded cards (after removing the card). */
export interface BoardMove {
  deal: BoardDeal;
  fromKey: string;
  toKey: string;
  index: number;
}

/**
 * A card moved on the board, within or across Open columns: optimistic, with rollback. The card moves in the cache at
 * once; the server gets a reorder (same stage) or a move with the neighbours the member saw. A refusal restores the
 * board as it was and the error tells the caller why; success or failure, the board is refetched so it shows the
 * server's order.
 */
export function useBoardMove(workspaceId: string, pipelineId: string, owner: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  const key = keys.board(identity.id, workspaceId, pipelineId, owner);
  return useMutation({
    mutationFn: ({ deal, fromKey, toKey, neighbours }: BoardMove & { neighbours: Neighbours }) =>
      fromKey === toKey
        ? dealsApi.reorder(workspaceId, deal, neighbours)
        : dealsApi.move(workspaceId, deal, { targetStageId: toKey, ...neighbours }),
    onMutate: async ({ deal, fromKey, toKey, index }) => {
      await client.cancelQueries({ queryKey: key });
      const previous = client.getQueryData<Board>(key);
      client.setQueryData<Board>(key, (board) => board && applyMove(board, { deal, fromKey, toKey, index }));
      return { previous };
    },
    onSuccess: (saved) => {
      client.setQueryData(keys.deal(identity.id, workspaceId, saved.id), saved);
      client.setQueryData<Board>(key, (board) =>
        board && {
          ...board,
          columns: board.columns.map((c) => ({ ...c, deals: c.deals.map((d) => (d.id === saved.id ? { ...d, version: saved.version } : d)) })),
        },
      );
    },
    onError: (_error, _input, context) => {
      if (context?.previous) client.setQueryData(key, context.previous);
    },
    onSettled: () => client.invalidateQueries({ queryKey: keys.deals(identity.id, workspaceId) }),
  });
}

/** The board with `deal` taken out of `fromKey` and put at `index` of `toKey`; counts and totals follow it. */
export function applyMove(board: Board, { deal, fromKey, toKey, index }: BoardMove): Board {
  return {
    ...board,
    columns: board.columns.map((column) => {
      let next = column;
      if (column.key === fromKey) {
        next = { ...next, deals: next.deals.filter((d) => d.id !== deal.id) };
        if (fromKey !== toKey) next = { ...next, count: Math.max(0, next.count - 1), total: shiftAmount(next.total, deal.amount, -1) };
      }
      if (column.key === toKey) {
        const deals = [...next.deals];
        deals.splice(Math.min(Math.max(index, 0), deals.length), 0, deal);
        next = { ...next, deals };
        if (fromKey !== toKey) next = { ...next, count: next.count + 1, total: shiftAmount(next.total, deal.amount, 1) };
      }
      return next;
    }),
  };
}
