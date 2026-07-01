#!/usr/bin/env node

/**
 * Bing Search — standalone CLI script for Pi / Claude Code.
 *
 * Usage:
 *   node bing-search.js "<query>"
 *   node bing-search.js "query1" "query2"    # multiple queries, auto-dedup
 *
 * Returns JSON via stdout. No dependencies (uses Node 18+ native fetch).
 */

const MAX_RESULTS = 10;
const MAX_SNIPPET_LENGTH = 200;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// Bing regional endpoints — cn.bing.com works in China but returns Chinese-filtered results.
// www.bing.com returns global results but may be slow/blocked in China.
// COOKIE_HEADER helps bypass Bing China's regional content gate for global queries.
const BING_COOKIE = "SRCHHPGUSR=ADLT=DEMOTE&NRSLT=10&SRCHLANG=zh-cn";

// ── Helpers ─────────────────────────────────────────────────────────────────
function htmlDecode(value) {
  return value
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function stripHtml(value) {
  return htmlDecode(value.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim());
}

function truncate(value, max) {
  return value.length <= max ? value : value.slice(0, max - 1) + "…";
}

function parseUrl(raw) {
  let url = raw;
  if (url.startsWith("//")) url = "https:" + url;
  if (!url.startsWith("http")) return null;
  if (url.includes("bing.com/search") || url.includes("go.microsoft.com")) return null;
  return url;
}

// ── Parse Bing HTML ─────────────────────────────────────────────────────────
function parseBingResults(html) {
  const results = [];
  const algoRe = /<li\s[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>([\s\S]*?)<\/li>/g;
  let m;

  while ((m = algoRe.exec(html)) !== null) {
    const block = m[1];
    if (!block) continue;

    const link = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;

    let title = stripHtml(link[2] ?? "")
      .replace(/<strong>/gi, "").replace(/<\/strong>/gi, "").trim();
    if (!title) continue;

    const url = parseUrl(link[1]);
    if (!url) continue;

    const cite = block.match(/<cite[^>]*>([\s\S]*?)<\/cite>/i);
    const cleanUrl = cite ? stripHtml(cite[1]) : "";
    const finalUrl = cleanUrl.startsWith("http") ? cleanUrl : url;

    const snip = block.match(/<p[^>]*class="[^"]*\bb_lineclamp\d+\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
    const snippet = snip ? truncate(stripHtml(snip[1]), MAX_SNIPPET_LENGTH) : "";

    results.push({ title, url: finalUrl, snippet });
  }

  return results;
}

// ── Search Bing ─────────────────────────────────────────────────────────────
async function searchBing(query) {
  const url = new URL("https://cn.bing.com/search");
  url.searchParams.set("q", query);
  url.searchParams.set("count", String(MAX_RESULTS));

  const res = await fetch(url.toString(), {
    headers: {
      "User-Agent": UA,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9,zh-CN;q=0.5",
      "Accept-Encoding": "gzip, deflate, br",
      "Cache-Control": "no-cache",
      Cookie: BING_COOKIE,
    },
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) return { error: `Bing returned HTTP ${res.status}`, results: [] };

  const html = await res.text();
  const results = parseBingResults(html);

  if (results.length === 0 && (html.includes("captcha") || html.includes("unusual traffic"))) {
    return { error: "Bing captcha triggered. Try again later.", results: [] };
  }

  return { results };
}

// ── Main ────────────────────────────────────────────────────────────────────
(async () => {
  const rawQueries = process.argv.slice(2).filter(Boolean);
  if (rawQueries.length === 0) {
    console.error(JSON.stringify({ error: "Usage: node bing-search.js \"<query>\" [\"query2\" ...]" }));
    process.exit(1);
  }

  // Support multiple queries (dedup by URL)
  const seen = new Set();
  const allResults = [];

  for (const q of rawQueries) {
    const { results, error } = await searchBing(q);
    if (error) {
      console.error(JSON.stringify({ error, results: [] }));
      process.exit(1);
    }
    for (const r of results) {
      if (!seen.has(r.url)) {
        seen.add(r.url);
        allResults.push(r);
      }
    }
  }

  console.log(JSON.stringify({ query: rawQueries.join(", "), results: allResults }, null, 2));
})();
