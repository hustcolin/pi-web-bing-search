import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { randomUUID } from "node:crypto";

// ── Configuration ──────────────────────────────────────────────────────────
const MAX_RESULTS = 10;
const MAX_SNIPPET_LENGTH = 200;
const REQUEST_TIMEOUT = 15_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// Bing regional endpoints — cn.bing.com works in China but returns Chinese-filtered results.
// www.bing.com returns global results but may be slow/blocked in China.
// COOKIE_HEADER helps bypass Bing China's regional content gate for global queries.
// The cookie `SRCHHPGUSR` hints at English results preference without changing Accept-Language.
const BING_COOKIE = "SRCHHPGUSR=ADLT=DEMOTE&NRSLT=10&SRCHLANG=zh-cn";

// ── Types ───────────────────────────────────────────────────────────────────
interface BingResult {
  title: string;
  url: string;
  snippet: string;
}

interface StoredSearchData {
  id: string;
  timestamp: number;
  query: string;
  queries?: string[];
  results: BingResult[];
  error?: string;
  warning?: string;
}

// ── Storage ─────────────────────────────────────────────────────────────────
const resultStore = new Map<string, StoredSearchData>();

function generateId(): string {
  return randomUUID().slice(0, 8);
}

function storeResult(data: StoredSearchData): void {
  resultStore.set(data.id, data);
}

function getResult(id: string): StoredSearchData | undefined {
  return resultStore.get(id);
}

function getAllResults(): StoredSearchData[] {
  return [...resultStore.values()];
}

function clearResults(): void {
  resultStore.clear();
}

// ── HTML Helpers ────────────────────────────────────────────────────────────
function htmlDecode(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function stripHtml(value: string): string {
  return htmlDecode(
    value
      .replace(/<[^>]*>/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return value.slice(0, Math.max(0, max - 1)) + "…";
}

// ── Bing HTML Parsing ───────────────────────────────────────────────────────
function parseBingResults(html: string): BingResult[] {
  const results: BingResult[] = [];
  const algoRegex = /<li\s[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>([\s\S]*?)<\/li>/g;
  let match: RegExpExecArray | null;

  while ((match = algoRegex.exec(html)) !== null) {
    const block = match[1];
    if (!block) continue;

    const linkMatch = block.match(
      /<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i,
    );
    if (!linkMatch) continue;

    let title = stripHtml(linkMatch[2] ?? "")
      .replace(/<strong>/gi, "")
      .replace(/<\/strong>/gi, "")
      .trim();
    if (!title) continue;

    let url = linkMatch[1];
    if (url.startsWith("//")) url = `https:${url}`;

    // Try to extract clean URL from <cite>
    const citeMatch = block.match(/<cite[^>]*>([\s\S]*?)<\/cite>/i);
    if (citeMatch) {
      const citeUrl = stripHtml(citeMatch[1]);
      if (citeUrl.startsWith("http")) url = citeUrl;
    }

    // Skip internal bing URLs
    if (url.includes("bing.com/search") || url.includes("go.microsoft.com")) continue;

    const snippetMatch = block.match(
      /<p[^>]*class="[^"]*\bb_lineclamp\d+\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i,
    );
    const snippet = snippetMatch ? truncate(stripHtml(snippetMatch[1]), MAX_SNIPPET_LENGTH) : "";

    results.push({ title, url, snippet });
  }

  return results;
}

// ── Bing Search ─────────────────────────────────────────────────────────────
async function searchBing(
  query: string,
  signal?: AbortSignal,
): Promise<{ results: BingResult[]; error?: string }> {
  const url = new URL("https://cn.bing.com/search");
  url.searchParams.set("q", query);
  url.searchParams.set("count", String(MAX_RESULTS));

  const controller = new AbortController();
  const combined = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT), controller.signal])
    : AbortSignal.timeout(REQUEST_TIMEOUT);

  try {
    const res = await fetch(url.toString(), {
      headers: {
        "User-Agent": UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9,zh-CN;q=0.5",
        "Accept-Encoding": "gzip, deflate, br",
        "Cache-Control": "no-cache",
        Cookie: BING_COOKIE,
      },
      signal: combined,
    });

    if (!res.ok) return { results: [], error: `Bing returned HTTP ${res.status}` };

    const html = await res.text();
    const results = parseBingResults(html);

    if (results.length === 0 && (html.includes("captcha") || html.includes("unusual traffic"))) {
      return { results: [], error: "Bing captcha triggered. Try again later." };
    }

    return { results };
  } catch (err) {
    const m = err instanceof Error ? err.message : String(err);
    if (m.toLowerCase().includes("abort")) throw err;
    return { results: [], error: `Search failed: ${m}` };
  }
}

// ── Token-optimized Formatting ──────────────────────────────────────────────
function formatResults(query: string, results: BingResult[], searchId: string, error?: string): string {
  if (error) return error;
  if (results.length === 0) return `No results found for "${query}".`;

  const lines: string[] = [`Web search results for "${query}" via bing.com [${searchId}]:`, ""];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    // One line title, one line URL, one line snippet = compact
    lines.push(`${i + 1}. ${r.title}`);
    lines.push(`   ${r.url}`);
    if (r.snippet) lines.push(`   ${r.snippet}`);
  }
  // Token-cheap reminder — one line, no padding
  lines.push("", `Use get_search_content with responseId="${searchId}" to re-fetch these results later.`);
  lines.push("Cite relevant URLs above in the final answer.");
  return lines.join("\n");
}

// ── Store + publish result ──────────────────────────────────────────────────
function storeAndPublish(
  pi: ExtensionAPI,
  data: StoredSearchData,
): void {
  storeResult(data);
  pi.appendEntry("bing-search-results", data);
}

// ── Normalize query list ────────────────────────────────────────────────────
function normalizeQueryList(raw: unknown[]): string[] {
  const out: string[] = [];
  for (const q of raw) {
    if (typeof q === "string") {
      const t = q.trim();
      if (t.length >= 2) out.push(t);
    }
  }
  return out;
}

// ── Extension entry ─────────────────────────────────────────────────────────
// Chinese domestic portal domains — if ALL results are from these,
// Bing China likely returned a blocking/redirect page instead of real results.
const CN_REDIRECT_DOMAINS = [
  "weixin.qq.com",
  "weibo.com",
  "m.weibo.cn",
  "baike.baidu.com",
  "www.sohu.com",
  "www.163.com",
  "www.zhihu.com",
  "www.douyin.com",
];

function isRedirectPage(results: BingResult[]): boolean {
  if (results.length === 0) return false;
  const cnCount = results.filter((r) =>
    CN_REDIRECT_DOMAINS.some((d) => r.url.includes(d)),
  ).length;
  return cnCount > results.length * 0.6; // >60% from redirect domains
}

export default function (pi: ExtensionAPI) {
  // ── Session lifecycle ──────────────────────────────────────────────────
  pi.on("session_shutdown", () => {
    clearResults();
  });

  // ── web_search tool ────────────────────────────────────────────────────
  pi.registerTool({
    name: "web_search",
    label: "Web Search",
    description:
      "Search the web via Bing (cn.bing.com). Returns structured results with titles, URLs, and snippets. No API key required, works in China. Supports single query or multiple queries for broader coverage.",
    promptSnippet:
      "Use for web research. Prefer {queries:[...]} with 2-3 varied angles for broader coverage over a single query.",
    promptGuidelines: [
      "Use web_search to find up-to-date information, documentation, or external facts.",
      "After searching, cite relevant returned URLs (not the search result page) in the final answer.",
    ],
    parameters: Type.Object({
      query: Type.Optional(
        Type.String({
          minLength: 2,
          description:
            "Single search query. For comprehensive research, prefer 'queries' for multiple angles.",
        }),
      ),
      queries: Type.Optional(
        Type.Array(Type.String(), {
          description:
            "Multiple queries searched in sequence, each returning its own set of results. Prefer for research — vary phrasing across 2-3 queries for broader coverage.",
        }),
      ),
    }),

    async execute(_toolCallId, params, signal, onUpdate, _ctx) {
      // Normalize query list — support both single and multiple
      const rawList: unknown[] = Array.isArray(params.queries)
        ? params.queries
        : params.query !== undefined
          ? [params.query]
          : [];
      const queryList = normalizeQueryList(rawList);

      if (queryList.length === 0) {
        return {
          content: [{ type: "text", text: "Error: No query provided. Use 'query' or 'queries' parameter." }],
          details: { error: "No query provided" },
        };
      }

      // Run all queries
      const allResults: BingResult[] = [];
      const queryResults: Array<{ query: string; count: number; error?: string }> = [];

      for (let i = 0; i < queryList.length; i++) {
        const q = queryList[i];

        onUpdate?.({
          content: [{ type: "text", text: `Searching ${i + 1}/${queryList.length}: "${q}"...` }],
          details: { phase: "search", progress: i / queryList.length, currentQuery: q },
        });

        const { results, error } = await searchBing(q, signal);

        queryResults.push({ query: q, count: results.length, error });
        allResults.push(...results);
      }

      // Deduplicate by URL
      const seen = new Set<string>();
      const deduped: BingResult[] = [];
      for (const r of allResults) {
        if (!seen.has(r.url)) {
          seen.add(r.url);
          deduped.push(r);
        }
      }

      // Build output
      // Store for get_search_content
      const searchId = generateId();

      const output = formatResults(queryList.join(", "), deduped, searchId);
      const stored: StoredSearchData = {
        id: searchId,
        timestamp: Date.now(),
        query: queryList[0] ?? "",
        queries: queryList.length > 1 ? queryList : undefined,
        results: deduped,
      };
      storeAndPublish(pi, stored);

      // After dedup, check for redirect-page pattern
      const isRedirect = isRedirectPage(deduped);
      const redirectWarning =
        isRedirect && deduped.length > 0
          ? "[WARN] Most results appear to be Chinese redirect pages (WeChat/Weibo/Baidu) rather than relevant search results. Try a more specific query with English terms. Consider using the available literature search scripts for academic research.\n\n"
          : "";

      // Build final output with optional warning
      const finalOutput = redirectWarning + output;


      // Check if any queries had errors
      const errors = queryResults.filter((r) => r.error);
      const hasError = errors.length > 0;

      return {
        content: [{ type: "text", text: errors.length > 0 ? `${finalOutput}\n\nErrors: ${errors.map((e) => `${e.query}: ${e.error}`).join("; ")}` : finalOutput }],
        details: {
          searchId,
          query: queryList[0] ?? "",
          queries: queryList.length > 1 ? queryList : undefined,
          queryCount: queryList.length,
          totalResults: deduped.length,
          source: "cn.bing.com",
          ...(hasError ? { errors: errors.map((e) => ({ query: e.query, error: e.error })) } : {}),
        },
      };
    },

    // ── TUI rendering ────────────────────────────────────────────────────
    renderCall(args, theme) {
      const input = args as { query?: string; queries?: string[] };
      const rawList = Array.isArray(input.queries)
        ? input.queries
        : input.query
          ? [input.query]
          : [];

      if (rawList.length === 0) {
        return [theme.fg("toolTitle", theme.bold("search ")) + theme.fg("error", "(no query)")];
      }

      if (rawList.length === 1) {
        const q = rawList[0] ?? "";
        const display = q.length > 60 ? q.slice(0, 57) + "..." : q;
        return [theme.fg("toolTitle", theme.bold("search ")) + theme.fg("accent", `"${display}"`)];
      }

      const lines = [theme.fg("toolTitle", theme.bold("search ")) + theme.fg("accent", `${rawList.length} queries`)];
      for (const q of rawList.slice(0, 3)) {
        const display = q.length > 45 ? q.slice(0, 42) + "..." : q;
        lines.push(theme.fg("muted", `  "${display}"`));
      }
      if (rawList.length > 3) {
        lines.push(theme.fg("muted", `  ... and ${rawList.length - 3} more`));
      }
      return lines;
    },

    renderResult(result, { isPartial }, theme) {
      const details = result.details as Record<string, unknown> | undefined;

      if (isPartial && details?.phase === "search") {
        const progress = (details.progress as number) ?? 0;
        const bar = "\u2588".repeat(Math.floor(progress * 10)) + "\u2591".repeat(10 - Math.floor(progress * 10));
        const query = (details.currentQuery as string) ?? "";
        const display = query.length > 35 ? query.slice(0, 32) + "..." : query;
        return [theme.fg("accent", `[${bar}] ${display}`)];
      }

      if (details?.error) return [theme.fg("error", `Error: ${details.error as string}`)];

      const count = (details?.totalResults as number) ?? 0;
      const queryCount = (details?.queryCount as number) ?? 1;
      const info = queryCount > 1 ? `${count} results (${queryCount} queries)` : `${count} results`;
      return [theme.fg("success", info), theme.fg("muted", "via cn.bing.com")];
    },
  });

  // ── get_search_content tool ────────────────────────────────────────────
  pi.registerTool({
    name: "get_search_content",
    label: "Get Stored Search Results",
    description:
      "Retrieve stored search results from a previous web_search call using its responseId. Use when you need to reference specific search results again.",
    parameters: Type.Object({
      responseId: Type.String({
        description: "The searchId returned in web_search details (e.g., 'a1b2c3d4')",
      }),
    }),

    async execute(_toolCallId, params) {
      const data = getResult(params.responseId);

      if (!data) {
        return {
          content: [{ type: "text", text: `No stored results found for responseId "${params.responseId}". Results are only available within the current session.` }],
          details: { error: "not_found", responseId: params.responseId },
        };
      }

      const lines: string[] = [
        `Stored search results [${data.id}] from ${new Date(data.timestamp).toLocaleString()}:`,
        "",
      ];

      for (let i = 0; i < data.results.length; i++) {
        const r = data.results[i];
        lines.push(`${i + 1}. ${r.title}`);
        lines.push(`   ${r.url}`);
        if (r.snippet) lines.push(`   ${r.snippet}`);
      }

      return {
        content: [{ type: "text", text: lines.join("\n") }],
        details: {
          responseId: data.id,
          timestamp: data.timestamp,
          query: data.query,
          queries: data.queries,
          resultCount: data.results.length,
        },
      };
    },

    renderCall(args, theme) {
      const { responseId } = args as { responseId: string };
      return [theme.fg("toolTitle", theme.bold("search ")) + theme.fg("accent", `get ${responseId}`)];
    },

    renderResult(result, _options, theme) {
      const details = result.details as Record<string, unknown> | undefined;
      if (details?.error === "not_found") {
        return [theme.fg("warning", `Not found: ${details.responseId as string}`)];
      }
      const count = (details?.resultCount as number) ?? 0;
      return [theme.fg("success", `${count} results restored`)];
    },
  });

  // ── /bing-status command ───────────────────────────────────────────────
  pi.registerCommand("bing-status", {
    description: "Show bing-search extension status",
    handler: async (_args, ctx) => {
      const all = getAllResults();
      const totalResults = all.reduce((sum, r) => sum + r.results.length, 0);
      ctx.ui.notify(
        `bing-search: ${all.length} searches cached, ${totalResults} total results. Source: cn.bing.com`,
        "info",
      );
    },
  });
}
