import { ToolContext, ToolResponse } from "./types.js";
import {
  KickMemberSchema,
  BanMemberSchema,
  UnbanMemberSchema,
  TimeoutMemberSchema
} from "../schemas.js";
import { handleDiscordError } from "../errorHandler.js";

export async function kickMemberHandler(
  args: unknown,
  context: ToolContext
): Promise<ToolResponse> {
  const { guildId, userId, reason } = KickMemberSchema.parse(args);
  try {
    if (!context.client.isReady()) {
      return {
        content: [{ type: "text", text: "Discord client not logged in." }],
        isError: true
      };
    }
    const guild = await context.client.guilds.fetch(guildId);
    const member = await guild.members.fetch(userId);
    if (!member) {
      return {
        content: [{ type: "text", text: `Cannot find member with ID: ${userId}` }],
        isError: true
      };
    }
    if (!member.kickable) {
      return {
        content: [{ type: "text", text: `Cannot kick ${member.user.tag} (${userId}): the bot's highest role must be above theirs and it needs the Kick Members permission.` }],
        isError: true
      };
    }
    const tag = member.user.tag;
    await member.kick(reason || "Kicked via API");
    return {
      content: [{ type: "text", text: `Successfully kicked ${tag} (${userId})` }]
    };
  } catch (error) {
    return handleDiscordError(error);
  }
}

export async function banMemberHandler(
  args: unknown,
  context: ToolContext
): Promise<ToolResponse> {
  const { guildId, userId, deleteMessageSeconds, reason } = BanMemberSchema.parse(args);
  try {
    if (!context.client.isReady()) {
      return {
        content: [{ type: "text", text: "Discord client not logged in." }],
        isError: true
      };
    }
    const guild = await context.client.guilds.fetch(guildId);
    // A user can be banned without being a member, so a failed fetch is not fatal --
    // it only means the bannable check has to be skipped.
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member && !member.bannable) {
      return {
        content: [{ type: "text", text: `Cannot ban ${member.user.tag} (${userId}): the bot's highest role must be above theirs and it needs the Ban Members permission.` }],
        isError: true
      };
    }
    await guild.members.ban(userId, {
      reason: reason || "Banned via API",
      ...(deleteMessageSeconds !== undefined ? { deleteMessageSeconds } : {})
    });
    return {
      content: [{
        type: "text",
        text: `Successfully banned ${member ? member.user.tag : "user"} (${userId})` +
          (deleteMessageSeconds ? `, deleting the last ${deleteMessageSeconds}s of their messages` : "")
      }]
    };
  } catch (error) {
    return handleDiscordError(error);
  }
}

export async function unbanMemberHandler(
  args: unknown,
  context: ToolContext
): Promise<ToolResponse> {
  const { guildId, userId, reason } = UnbanMemberSchema.parse(args);
  try {
    if (!context.client.isReady()) {
      return {
        content: [{ type: "text", text: "Discord client not logged in." }],
        isError: true
      };
    }
    const guild = await context.client.guilds.fetch(guildId);
    await guild.members.unban(userId, reason || "Unbanned via API");
    return {
      content: [{ type: "text", text: `Successfully unbanned user ${userId}` }]
    };
  } catch (error) {
    return handleDiscordError(error);
  }
}

export async function timeoutMemberHandler(
  args: unknown,
  context: ToolContext
): Promise<ToolResponse> {
  const { guildId, userId, durationMinutes, reason } = TimeoutMemberSchema.parse(args);
  try {
    if (!context.client.isReady()) {
      return {
        content: [{ type: "text", text: "Discord client not logged in." }],
        isError: true
      };
    }
    const guild = await context.client.guilds.fetch(guildId);
    const member = await guild.members.fetch(userId);
    if (!member) {
      return {
        content: [{ type: "text", text: `Cannot find member with ID: ${userId}` }],
        isError: true
      };
    }
    if (!member.moderatable) {
      return {
        content: [{ type: "text", text: `Cannot time out ${member.user.tag} (${userId}): the bot's highest role must be above theirs and it needs the Moderate Members permission.` }],
        isError: true
      };
    }
    // null clears an active timeout; any other value is a duration in milliseconds.
    await member.timeout(durationMinutes === 0 ? null : durationMinutes * 60_000, reason || "Timeout set via API");
    return {
      content: [{
        type: "text",
        text: durationMinutes === 0
          ? `Successfully cleared the timeout on ${member.user.tag} (${userId})`
          : `Successfully timed out ${member.user.tag} (${userId}) for ${durationMinutes} minute(s)`
      }]
    };
  } catch (error) {
    return handleDiscordError(error);
  }
}
