// Static, genuine-looking project files. `client.ts` is the "safe file" the panic
// key jumps to; README.md doubles as the built-in help.
(() => {
  'use strict';
  const T = globalThis.TVSC;

  const CLIENT = `import { EventEmitter } from "node:events";
import type { Cursor, Page, Post } from "./types";

const DEFAULT_PAGE_SIZE = 25;
const RETRY_DELAYS_MS = [250, 1000, 4000];

export interface ClientOptions {
  baseUrl: string;
  token?: string;
  pageSize?: number;
}

/**
 * Thin wrapper around the timeline HTTP API with cursor pagination
 * and exponential backoff on 429/5xx responses.
 */
export class TimelineClient extends EventEmitter {
  private readonly pageSize: number;

  constructor(private readonly options: ClientOptions) {
    super();
    this.pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  }

  async *pages(feed: string, cursor?: Cursor): AsyncGenerator<Page<Post>> {
    let next = cursor;
    do {
      const page = await this.request<Page<Post>>(\`/feeds/\${feed}\`, {
        cursor: next,
        limit: this.pageSize,
      });
      this.emit("page", page);
      yield page;
      next = page.nextCursor;
    } while (next);
  }

  private async request<T>(path: string, query: Record<string, unknown>): Promise<T> {
    const url = new URL(path, this.options.baseUrl);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    for (const delay of [0, ...RETRY_DELAYS_MS]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      const res = await fetch(url, { headers: this.headers() });
      if (res.ok) return (await res.json()) as T;
      if (res.status !== 429 && res.status < 500) break;
    }
    throw new Error(\`Request failed: \${url.pathname}\`);
  }

  private headers(): Record<string, string> {
    const { token } = this.options;
    return token ? { authorization: \`Bearer \${token}\` } : {};
  }
}
`;

  const PKG = (name) => `{
  "name": "${name}",
  "version": "0.4.2",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "build": "tsc -p tsconfig.build.json",
    "test": "vitest run",
    "lint": "eslint . --max-warnings 0"
  },
  "dependencies": {
    "fastify": "^5.2.1",
    "pino": "^9.6.0",
    "zod": "^3.24.1"
  },
  "devDependencies": {
    "@types/node": "^22.10.5",
    "eslint": "^9.18.0",
    "tsx": "^4.19.2",
    "typescript": "^5.7.3",
    "vitest": "^2.1.8"
  }
}
`;

  const README = (name) => `# ${name}

Sync worker and read API for timeline feeds.

## Layout

- \`src/feeds\` - feed snapshots (\`for_you\`, \`following\`, \`liked\`, \`saved\`)
- \`src/threads\` - a single entry with its replies
- \`src/users\` - per-author entries
- \`src/queries\` - saved searches
- \`src/lib\` - HTTP client

## Keybindings

| Key | Action |
| --- | --- |
| \`Ctrl+P\` | Go to file - type \`@name\` for an author, anything else to search |
| \`Ctrl+Shift+P\` / \`F1\` | Command palette |
| \`Esc\` \`Esc\` | Jump to \`client.ts\` |
| \`Alt+I\` | Media preview: hover / inline / off |
| \`Alt+Down\` / \`Alt+Up\` | Next / previous entry |
| \`Ctrl+B\` | Toggle side bar |
| \`Ctrl+J\` | Toggle panel (terminal) |
| \`Alt+Shift+T\` | Toggle the upstream page |

## Editor

- Click an \`author\` value to open that author, click the annotation above an entry to open its replies.
- Hover a \`./media/...\` path to peek, click to open it in a tab.
- Click the language mode in the status bar to switch between TypeScript and Python.

## Terminal

\`help\`, \`feed\`, \`following\`, \`open @name\`, \`search <text>\`, \`img hover|inline|off\`, \`lang ts|py\`, \`reload\`
`;

  T.decoys = (project) => ({
    'client.ts': { path: ['src', 'lib', 'client.ts'], lang: 'ts', text: CLIENT },
    'package.json': { path: ['package.json'], lang: 'json', text: PKG(project) },
    'README.md': { path: ['README.md'], lang: 'md', text: README(project) },
  });
})();
