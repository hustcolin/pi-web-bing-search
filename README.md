# pi-web-bing-search

Bing web search extension for [Pi coding agent](https://pi.dev). **Zero config, no API key needed.** Scrapes `cn.bing.com` for structured search results — works great in China without VPN.

## Why

Existing Pi web search extensions rely on services that are blocked or limited in China:

| Extension | Problem |
|-----------|---------|
| `pi-web-access` | Uses Google/Gemini — blocked in China |
| `pi-websearch` | DuckDuckGo default — blocked in China |
| `pi-search-hub` | Brave only 2000 free queries/month — quota runs out fast |

**pi-web-bing-search** uses `cn.bing.com` directly:

- ✅ **No API key** — zero configuration
- ✅ **No monthly quota** — unlimited searches (rate-limited only)
- ✅ **Works in China** — `cn.bing.com` is fully accessible
- ✅ **Lightweight** — pure HTTP, no browser/chrome/ffmpeg dependencies
- ✅ **Zero npm deps** — only uses platform built-ins + TypeScript

## Install

```bash
pi install git:github.com/hustcolin/pi-web-bing-search
```

Or load it as a local extension for testing:

```bash
pi -e ./index.ts
```

## Usage

After installing, just ask naturally:

```
Search for 马斯克 最新动态
```

Or use the tools directly:

### web_search — Single query

```
web_search({ query: "Elon Musk latest news" })
```

### web_search — Multiple queries (broader coverage)

```
web_search({ queries: ["Elon Musk Tesla news", "马斯克 SpaceX 最新进展"] })
```

Multiple queries are deduplicated by URL automatically. Prefer this for comprehensive research.

### get_search_content — Re-fetch stored results

Each search is stored with a `searchId`. Use it to retrieve results again:

```
get_search_content({ responseId: "a1b2c3d4" })
```

### /bing-status command

In interactive mode, check cached search status:

```
/bing-status
```

## Tools

| Tool | Description |
|------|-------------|
| `web_search` | Search the web via Bing. Supports `query` (single) or `queries` (multiple). Returns titles, URLs, and snippets. |
| `get_search_content` | Retrieve previously stored search results by `responseId`. |

## Configuration

**Zero configuration required.** The extension automatically uses `cn.bing.com` and works immediately after install.

No config files, no API keys, no environment variables.

## How it works

1. Sends an HTTP GET to `https://cn.bing.com/search?q=...` with a browser User-Agent
2. Parses the HTML `<li class="b_algo">` elements for titles, URLs, and snippets
3. Deduplicates results across multiple queries
4. Returns compact, token-efficient formatted output

## Token optimization

The extension is designed with token efficiency in mind, following patterns from `pi-web-access` and `pi-websearch`:

- **Compact formatting** — one line per title, URL, and snippet
- **No redundant metadata** — no verbose JSON dumps in output text
- **Truncated snippets** — 200 character max per snippet
- **Deduplication** — automatic URL dedup for multi-query searches
- **Minimal instructions** — single-line reminder to cite URLs (no verbose boilerplate)

## Project structure

```
pi-web-bing-search/
├── index.ts         # Extension entry point — single file, no dependencies
├── package.json     # Pi package manifest
└── README.md        # This file
```

## Requirements

- Pi v0.37.3+
- Node.js 18+

## License

MIT
