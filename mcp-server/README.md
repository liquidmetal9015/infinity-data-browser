# Infinity Data MCP Server

Standalone [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server exposing Infinity N4/N5 game data, fireteam charts, wiki rules, ITS rules, F2F dice calculations, army code parsing, and stateful list building over stdio.

Reads only local static JSON/Markdown files in `data/` — no backend server or Postgres database required.

## Prerequisites

- **Node.js >= 20** (tested on Node 20.x)
- npm

## Setup

```bash
git clone https://github.com/liquidmetal9015/infinity-data.git
cd infinity-data
npm install
```

## Running the Server

```bash
npm run mcp
# or via the portable wrapper script:
./run_mcp.sh
```

The server resolves `data/` relative to `mcp-server/paths.ts`, so it can be launched from **any working directory**.

## Environment Variables

| Variable | Optional | Description |
|----------|----------|-------------|
| `INFINITY_DATA_DIR` | Yes | Override the path to the `data/` directory (defaults to `<repo>/data`). |
| `INFINITY_LISTS_FILE` | Yes | Path to a JSON file used to persist list-builder working state across server restarts. If unset, list-builder state is in-memory only. |

## MCP Client Configuration Example

Add to your MCP client configuration (e.g. Claude Desktop, Cursor, Muse, etc.):

```json
{
  "mcpServers": {
    "infinity-data": {
      "command": "/path/to/infinity-data/node_modules/.bin/tsx",
      "args": ["/path/to/infinity-data/mcp-server/index.ts"],
      "env": {
        "INFINITY_LISTS_FILE": "/path/to/your/infinity-lists.json"
      }
    }
  }
}
```

Or using `run_mcp.sh`:

```json
{
  "mcpServers": {
    "infinity-data": {
      "command": "/path/to/infinity-data/run_mcp.sh",
      "env": {
        "INFINITY_LISTS_FILE": "/path/to/your/infinity-lists.json"
      }
    }
  }
}
```

## Key Tools for Agents

- **`server_info`** — Call first to inspect `generatedAt`, `sourceVersion`, and loaded unit/faction/wiki counts.
- **`parse_army_code`** — Decodes a Base64 CB Army code. Defaults to `detail: "summary"` (compact breakdown + specialist/hackable flags); pass `detail: "full"` for full stats, range bands, and rule summaries. Any unresolved unit/option IDs are reported in `warnings`.
- **`search_units`**, **`get_unit_details`**, **`get_faction_roster`**, **`get_faction_context`**, **`validate_fireteam`** — Query catalog data and fireteam charts.
- **`search_wiki`**, **`read_wiki_page`**, **`search_its_rules`**, **`read_its_rules`** — Look up Infinity wiki and ITS rules.
- **`calculate_f2f`**, **`analyze_matchup`**, **`analyze_classifieds`**, **`compare_lists`** — Combat math and list analysis.
- **`create_list`**, **`add_unit`**, **`remove_unit`**, **`get_list_status`**, **`export_army_code`** — Stateful list builder (persisted when `INFINITY_LISTS_FILE` is set).

## Testing

```bash
npm run test:mcp
```
