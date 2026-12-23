import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { type Context, createContext } from "./core/context.js";
import { VERSION } from "./core/http.js";
import { describe } from "./core/report.js";
import { type Tool, tools, toText } from "./tools.js";

export function createServer(ctx: Context): McpServer {
  const server = new McpServer({ name: "tw-life-api-toolbox", version: VERSION });
  for (const tool of Object.values(tools) as unknown as Tool[]) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input.extend({
          refresh: z.boolean().optional().describe("true 時不用快取，重新向官方查詢"),
        }),
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      async ({ refresh, ...args }: Record<string, unknown>) => {
        try {
          const result = await tool.run({ ...ctx, refresh: refresh === true }, args);
          return {
            content: [{ type: "text" as const, text: toText(tool, result) }],
            structuredContent: { ...result },
          };
        } catch (e) {
          return { content: [{ type: "text" as const, text: describe(e, ctx.env) }], isError: true };
        }
      },
    );
  }
  return server;
}

/** Keys are only asked for by the tools that need them, so the server always starts. */
export function startMcp(): void {
  const ctx = createContext({ progress: (message) => console.error(message) });
  serveStdio(() => createServer(ctx));
}
