const sorts = ["default", "amount_desc", "amount_asc", "name_asc", "name_desc"];
export function archiveFilters(params: URLSearchParams) {
  const page = Number(params.get("page"));
  const sort = params.get("sort") || "";
  return {
    q: (params.get("q") || "").trim().slice(0, 100),
    scope: params.get("scope") === "review" ? "review" : "all",
    sort: sorts.includes(sort) ? sort : "default",
    page:
      Number.isSafeInteger(page) && page > 0 && page <= 1_000_000 ? page : 1,
  };
}
export type ArchiveFilters = ReturnType<typeof archiveFilters>;
export function archiveParams(filters: ArchiveFilters) {
  return new URLSearchParams({ ...filters, page: String(filters.page) });
}
