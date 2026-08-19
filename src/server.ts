import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { Client } from "discord.js";
import { z } from "zod";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { toolList } from './toolList.js';
import {
  createToolContext,
  loginHandler,
  sendMessageHandler,
  getForumChannelsHandler,
  createForumPostHandler,
  getForumPostHandler,
  listForumThreadsHandler,
  replyToForumHandler,
  deleteForumPostHandler,
  getForumTagsHandler,
  setForumTagsHandler,
  updateForumPostHandler,
  editMessageHandler,
  createTextChannelHandler,
  createForumChannelHandler,
  editChannelHandler,
  deleteChannelHandler,
  readMessagesHandler,
  getServerInfoHandler,
  addReactionHandler,
  addMultipleReactionsHandler,
  removeReactionHandler,
  getReactionUsersHandler,
  deleteMessageHandler,
  createWebhookHandler,
  sendWebhookMessageHandler,
  editWebhookHandler,
  deleteWebhookHandler,
  createCategoryHandler,
  editCategoryHandler,
  deleteCategoryHandler,
  createVoiceChannelHandler,
  setChannelPermissionsHandler,
  removeChannelPermissionsHandler,
  listRolesHandler,
  createRoleHandler,
  editRoleHandler,
  deleteRoleHandler,
  assignRoleHandler,
  removeRoleHandler,
  listMembersHandler,
  getMemberHandler,
  searchMembersHandler,
  listRoleMembersHandler,
  getChannelPermissionsHandler,
  kickMemberHandler,
  banMemberHandler,
  unbanMemberHandler,
  timeoutMemberHandler,
  listServersHandler,
  searchMessagesHandler
} from './tools/tools.js';
import { ToolHandler } from './tools/types.js';
import { MCPTransport } from './transport.js';
import { info, error } from './logger.js';

const CLIENT_STATE_LOG_INTERVAL_MS = 5 * 60 * 1000; // was 10_000

// Every tool name maps to the handler that serves it.
export const toolHandlers: Record<string, ToolHandler> = {
  discord_create_category: createCategoryHandler,
  discord_edit_category: editCategoryHandler,
  discord_delete_category: deleteCategoryHandler,
  discord_login: loginHandler,
  discord_send: sendMessageHandler,
  discord_get_forum_channels: getForumChannelsHandler,
  discord_create_forum_post: createForumPostHandler,
  discord_get_forum_post: getForumPostHandler,
  discord_list_forum_threads: listForumThreadsHandler,
  discord_reply_to_forum: replyToForumHandler,
  discord_delete_forum_post: deleteForumPostHandler,
  discord_get_forum_tags: getForumTagsHandler,
  discord_set_forum_tags: setForumTagsHandler,
  discord_update_forum_post: updateForumPostHandler,
  discord_edit_message: editMessageHandler,
  discord_create_text_channel: createTextChannelHandler,
  discord_create_forum_channel: createForumChannelHandler,
  discord_edit_channel: editChannelHandler,
  discord_delete_channel: deleteChannelHandler,
  discord_read_messages: readMessagesHandler,
  discord_get_server_info: getServerInfoHandler,
  discord_add_reaction: addReactionHandler,
  discord_add_multiple_reactions: addMultipleReactionsHandler,
  discord_remove_reaction: removeReactionHandler,
  discord_get_reaction_users: getReactionUsersHandler,
  discord_delete_message: deleteMessageHandler,
  discord_create_webhook: createWebhookHandler,
  discord_send_webhook_message: sendWebhookMessageHandler,
  discord_edit_webhook: editWebhookHandler,
  discord_delete_webhook: deleteWebhookHandler,
  discord_list_servers: listServersHandler,
  discord_search_messages: searchMessagesHandler,
  discord_list_roles: listRolesHandler,
  discord_create_role: createRoleHandler,
  discord_edit_role: editRoleHandler,
  discord_delete_role: deleteRoleHandler,
  discord_assign_role: assignRoleHandler,
  discord_remove_role: removeRoleHandler,
  discord_list_members: listMembersHandler,
  discord_get_member: getMemberHandler,
  discord_create_voice_channel: createVoiceChannelHandler,
  discord_set_channel_permissions: setChannelPermissionsHandler,
  discord_remove_channel_permissions: removeChannelPermissionsHandler,
  discord_get_channel_permissions: getChannelPermissionsHandler,
  discord_search_members: searchMembersHandler,
  discord_list_role_members: listRoleMembersHandler,
  discord_kick_member: kickMemberHandler,
  discord_ban_member: banMemberHandler,
  discord_unban_member: unbanMemberHandler,
  discord_timeout_member: timeoutMemberHandler
};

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
        const handler = toolHandlers[name];
        if (!handler) {
          throw new Error(`Unknown tool: ${name}`);
        }
        this.logClientState(`before ${name} handler`);
        const toolResponse = await handler(args, this.toolContext);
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