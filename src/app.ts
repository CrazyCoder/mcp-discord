import { InMemoryEventStore } from '@modelcontextprotocol/sdk/examples/shared/inMemoryEventStore.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest, SetLevelRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { randomUUID } from 'crypto';
import { Client, GatewayIntentBits } from 'discord.js';
import { config as dotenvConfig } from 'dotenv';
import express, { Request, Response } from 'express';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { info, Level, setLevel, warning } from './notifications.js';
import { createToolContext } from './tools/tools.js';
import { toolRegistry, rawShape } from './toolRegistry.js';
import { CLIENT_STATE_LOG_INTERVAL_MS } from './server.js';
import { toolList } from './toolList.js';

// Load environment variables from .env file if exists
dotenvConfig();

// Every MCP server currently connected to a transport. Diagnostics fan out to all of them.
const liveServers = new Set<Server>();

function broadcastInfo(message: string) {
    for (const server of liveServers) info(server, message);
}

function broadcastWarning(message: string) {
    for (const server of liveServers) warning(server, message);
}

/**
 * Create and return a configured MCP server wired with the Discord client.
 * The server registers tools programmatically using the handlers and schemas
 * exported from the local modules to avoid a large switch statement.
 */
function createMcpServer(client: Client) {
    const server = new McpServer(
        { name: 'discord-mcp-server', version: '1.0.0' },
        { capabilities: { tools: {}, logging: {} } }
    );
    // attach the Discord client to the tool context for use in handlers
    const toolContext = createToolContext(client);
    // There is one server per session, so diagnostics go to every live one. Stashing the
    // newest on the shared client instead would silence the others, and would stop logging
    // entirely once that one session closed.
    liveServers.add(server.server);

    // Registrations come from the shared registry, so the HTTP transport exposes exactly
    // the same tools as the stdio one.
    const toolMap = Object.entries(toolRegistry).map(([name, entry]) => ({ name, ...entry }));

    // Most zod schemas carry no .description, so take the wording clients actually read from
    // toolList -- the same text the stdio transport advertises.
    const descriptions = new Map(toolList.map(entry => [entry.name, entry.description]));

    // Register each tool on the MCP server. A failure here means a tool silently missing from
    // the server, so it stops the boot instead of being logged and skipped.
    for (const t of toolMap) {
        try {
            server.tool(
                t.name,
                descriptions.get(t.name) ?? t.schema.description ?? '',
                rawShape(t.schema), async (args: any) => {
                    // Handlers follow the signature: (args, context) => Promise<ToolResponse>.
                    // ToolResponse types `content[].type` as string, wider than the SDK's literal union.
                    return await t.handler(args, toolContext) as any;
                });
        } catch (err) {
            // Not warning(): this server has no transport yet, so an MCP notification would be
            // dropped and the operator would see the throw with no indication of which tool.
            process.stderr.write(`Failed to register tool ${t.name}: ${String(err)}\n`);
            throw err;
        }
    }

    // Handle logging method separately
    server.server.setRequestHandler(SetLevelRequestSchema, async (request) => {
        const levelParam = request.params.level as Level | undefined;
        const ok = setLevel(levelParam || 'info');
        // Empty result on success, error on failure
        if (!ok) {
            throw { code: -32602, message: 'Invalid log level' };
        }
        return {};
    });

    return server;
}

// Helper to create a Discord client with sensible defaults used by the CLI
function createDiscordClient(token?: string) {
    const client = new Client({
        intents: [
            GatewayIntentBits.Guilds,
            GatewayIntentBits.GuildMessages,
            GatewayIntentBits.MessageContent,
            GatewayIntentBits.GuildMembers
        ]
    });
    if (token) {
        client.token = token;
        // Auto-login on startup if token is available
        (async () => {
            try {
                await client.login(token);
                broadcastInfo('Successfully logged in to Discord');
            } catch (err: any) {
                if (typeof err.message === 'string' && err.message.includes('Privileged intent provided is not enabled or whitelisted')) {
                    broadcastWarning('Discord login failed due to missing privileged intents. Please enable the required intents in the Discord Developer Portal.');
                } else {
                    broadcastWarning('Discord login failed: ' + String(err));
                }
            }
        })();
    }
    let clientStatusInterval: NodeJS.Timeout | null = null;

    function logClientState(context: string) {
        // log() already skips a server with no transport.
        broadcastInfo(`Discord client state [${context}]: ${JSON.stringify({
            isReady: client.isReady(),
            hasToken: !!client.token,
            user: client.user ? {
                id: client.user.id,
                tag: client.user.tag,
            } : null
        })}`);
    }
    clientStatusInterval = setInterval(() => {
        logClientState("periodic check");
    }, CLIENT_STATE_LOG_INTERVAL_MS);
    client.on('ready', () => {
        logClientState("on ready event");
    });
    client.on('disconnect', () => {
        logClientState("on disconnect event");
        if (clientStatusInterval) {
            clearInterval(clientStatusInterval);
            clientStatusInterval = null;
        }
    });
    return client;
}

// Configuration from command-line arguments or environment variables
const config = {
    DISCORD_TOKEN: (() => {
        try {
            // First check for command-line argument
            const tokenIndex = process.argv.indexOf('--config');
            if (tokenIndex !== -1 && tokenIndex + 1 < process.argv.length) {
                const configArg = process.argv[tokenIndex + 1];
                if (typeof configArg === 'string') {
                    try {
                        const parsedConfig = JSON.parse(configArg);
                        return parsedConfig.DISCORD_TOKEN;
                    } catch (err) {
                        // If not valid JSON, try using the string directly
                        return configArg;
                    }
                }
            }
            // Then try environment variable
            return process.env.DISCORD_TOKEN;
        } catch (err) {
            process.stderr.write('Error parsing configuration: ' + String(err) + '\n');
            return null;
        }
    })(),
    TRANSPORT: (() => {
        // Check for transport type argument
        const transportIndex = process.argv.indexOf('--transport');
        if (transportIndex !== -1 && transportIndex + 1 < process.argv.length) {
            return process.argv[transportIndex + 1];
        }
        // Default to stdio
        return 'stdio';
    })(),
    HTTP_PORT: (() => {
        // Check for port argument
        const portIndex = process.argv.indexOf('--port');
        if (portIndex !== -1 && portIndex + 1 < process.argv.length) {
            return parseInt(process.argv[portIndex + 1]);
        }
        // Default port for MCP
        return 8080;
    })()
};

const discord = createDiscordClient(config.DISCORD_TOKEN);

const app = express();
app.use(express.json());

// region MCP Streamable HTTP Transport Handlers
const transports: { [sessionId: string]: StreamableHTTPServerTransport } = {};
const mcpPostHandler = async (req: Request, res: Response) => {
    const sessionId = req.headers['mcp-session-id'] as string;
    if (sessionId) {
        process.stderr.write(`Received MCP request for session: ${sessionId}\n`);
    } else {
        process.stderr.write('Request body:' + JSON.stringify(req.body) + '\n');
    }

    try {
        let transport: StreamableHTTPServerTransport;
        if (sessionId && transports[sessionId]) {
            transport = transports[sessionId];
        } else if (!sessionId && isInitializeRequest(req.body)) {
            // New session initialization
            const eventStore = new InMemoryEventStore();
            transport = new StreamableHTTPServerTransport({
                sessionIdGenerator: () => randomUUID(),
                eventStore,
                enableJsonResponse: true, // Enable JSON response mode
                onsessioninitialized: sessionId => {
                    // Store the transport by session ID for future requests
                    transports[sessionId] = transport;
                    process.stderr.write(`Initialized new MCP session: ${sessionId}\n`);
                }
            });

            // One McpServer per session: the SDK's Protocol allows a single transport per
            // instance, so sharing one across sessions makes every connect after the first throw.
            // The Discord client stays shared, keeping one gateway connection per token.
            const sessionServer = createMcpServer(discord);

            // Set up onclose handler to clean up transport
            transport.onclose = () => {
                liveServers.delete(sessionServer.server);
                const sid = transport.sessionId;
                if (sid && transports[sid]) {
                    delete transports[sid];
                    process.stderr.write(`Closed and removed MCP session: ${sid}\n`);
                }
            };

            await sessionServer.connect(transport);

            await transport.handleRequest(req, res, req.body);
            return;
        } else {
            // Invalid request without session ID
            res.status(400).json({
                jsonrpc: "2.0",
                error: { code: -32000, message: "Invalid or missing MCP session ID." },
                id: req.body.id || null
            });
            return;
        }

        // Handle the request with the existing transport - no need to reconnect
        await transport.handleRequest(req, res, req.body);
    } catch (err) {
        process.stderr.write('Error handling MCP request: ' + String(err) + '\n');
        if (!res.headersSent) {
            res.status(500).json({
                jsonrpc: "2.0",
                error: { code: -32000, message: "Internal server error." },
                id: req.body.id || null
            });
        }
    }
};
// Handle GET requests for SSE streams (using built-in support from StreamableHTTP)
const mcpGetHandler = async (req: Request, res: Response) => {
    const sessionId = req.headers['mcp-session-id'] as string | undefined;
    if (!sessionId || !transports[sessionId]) {
        res.status(400).send('Invalid or missing session ID');
        return;
    }

    // Check for Last-Event-ID header for resumability
    const lastEventId = req.headers['last-event-id'] as string | undefined;
    if (lastEventId) {
        process.stderr.write(`Client reconnecting with Last-Event-ID: ${lastEventId}\n`);
    } else {
        process.stderr.write(`Establishing new SSE stream for session ${sessionId}\n`);
    }

    const transport = transports[sessionId];
    await transport.handleRequest(req, res);
};
// Handle DELETE requests for session termination (according to MCP spec)
const mcpDeleteHandler = async (req: Request, res: Response) => {
    const sessionId = req.headers['mcp-session-id'] as string | undefined;
    if (!sessionId || !transports[sessionId]) {
        res.status(400).send('Invalid or missing session ID');
        return;
    }

    process.stderr.write(`Received session termination request for session ${sessionId}\n`);

    try {
        const transport = transports[sessionId];
        await transport.handleRequest(req, res);
    } catch (error) {
        process.stderr.write('Error handling session termination:' + String(error) + '\n');
        if (!res.headersSent) {
            res.status(500).send('Error processing session termination');
        }
    }
};
// endregion

// Handle both Stdio and HTTP transports based on configuration
if (config.TRANSPORT.toLowerCase() === 'http') {
    // HTTP transport endpoints
    app.post('/mcp', mcpPostHandler);
    app.get('/mcp', mcpGetHandler);
    app.delete('/mcp', mcpDeleteHandler);

    const port = config.HTTP_PORT || 8080;
    app.listen(port, error => {
        if (error) {
            process.stderr.write('Error starting MCP HTTP server: ' + String(error) + '\n');
            process.exit(1);
        }
        process.stderr.write(`MCP Streamable HTTP Server listening on port ${port}\n`);
    });

    // Handle server shutdown
    process.on('SIGINT', async () => {
        process.stderr.write('Shutting down server...\n');

        // Close all active transports to properly clean up resources
        for (const sessionId in transports) {
            try {
                process.stderr.write(`Closing transport for session ${sessionId}\n`);
                await transports[sessionId].close();
                delete transports[sessionId];
            } catch (error) {
                process.stderr.write(`Error closing transport for session ${sessionId}:` + String(error) + '\n');
            }
        }
        process.stderr.write('Server shutdown complete\n');
        process.exit(0);
    });
} else {
    // Stdio transport
    const transport = new StdioServerTransport();
    await createMcpServer(discord).connect(transport);
    process.stderr.write('MCP Stdio Server started. Awaiting messages...\n');

}
