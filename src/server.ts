import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { Client } from "discord.js";
import { z } from "zod";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { toolList } from './toolList.js';
import { createToolContext } from './tools/tools.js';
import { toolRegistry } from './toolRegistry.js';
import { MCPTransport } from './transport.js';
import { info, error } from './logger.js';

const CLIENT_STATE_LOG_INTERVAL_MS = 5 * 60 * 1000; // was 10_000

export class DiscordMCPServer {
  private server: Server;
  private toolContext: ReturnType<typeof createToolContext>;
  private clientStatusInterval: NodeJS.Timeout | null = null;

  constructor(
    private client: Client, 
    private transport: MCPTransport
  ) {
    this.server = new Server(
      {
        name: "MCP-Discord",
        version: "1.0.0"
      },
      {
        capabilities: {
          tools: {}
        }
      }
    );

    this.toolContext = createToolContext(client);
    this.setupHandlers();
  }

  private setupHandlers() {
    // Set up the tool list
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      return {
        tools: toolList
      };
    });

    // Handle tool execution requests
    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      try {
        const entry = toolRegistry[name];
        if (!entry) {
          throw new Error(`Unknown tool: ${name}`);
        }
        this.logClientState(`before ${name} handler`);
        const toolResponse = await entry.handler(args, this.toolContext);
        // Only discord_login changes the client state a later call depends on.
        if (name === "discord_login") {
          this.logClientState("after discord_login handler");
        }
        return toolResponse;
      } catch (error) {
        if (error instanceof z.ZodError) {
          return {
            content: [{
              type: "text",
              text: `Invalid arguments: ${error.errors
                .map((e: z.ZodIssue) => `${e.path.join(".")}: ${e.message}`)
                .join(", ")}`
            }],
            isError: true
          };
        }

        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        return {
          content: [{ type: "text", text: `Error executing tool: ${errorMessage}` }],
          isError: true
        };
      }
    });
  }

  private logClientState(context: string) {
    info(`Discord client state [${context}]: ${JSON.stringify({
      isReady: this.client.isReady(),
      hasToken: !!this.client.token,
      user: this.client.user ? {
        id: this.client.user.id,
        tag: this.client.user.tag,
      } : null
    })}`);
  }

  async start() {
    // Add client to server context so transport can access it
    (this.server as any)._context = { client: this.client };
    (this.server as any).client = this.client;
    
    // Setup periodic client state logging
    this.clientStatusInterval = setInterval(() => {
      this.logClientState("periodic check");
    }, CLIENT_STATE_LOG_INTERVAL_MS);
    
    await this.transport.start(this.server);
  }

  async stop() {
    // Clear the periodic check interval
    if (this.clientStatusInterval) {
      clearInterval(this.clientStatusInterval);
      this.clientStatusInterval = null;
    }

    let transportError: unknown;
    try {
      await this.transport.stop();
    } catch (err) {
      transportError = err;
      error('Error stopping MCP transport: ' + String(err));
    } finally {
      // Always tear down Discord, even if transport cleanup fails.
      try {
        await this.client.destroy();
      } catch (err) {
        error('Error destroying Discord client: ' + String(err));
        if (!transportError) transportError = err;
      }
    }

    if (transportError) throw transportError;
  }
} 