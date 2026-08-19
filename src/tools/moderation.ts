import { GuildMember } from "discord.js";
import { ToolContext, ToolResponse } from "./types.js";
import {
  KickMemberSchema,
  BanMemberSchema,
  UnbanMemberSchema,
  TimeoutMemberSchema
} from "../schemas.js";
import { handleDiscordError } from "../errorHandler.js";

function notLoggedIn(): ToolResponse {
  return {
    content: [{ type: "text", text: "Discord client not logged in." }],
    isError: true
  };
}

// Discord ranks every moderation action: the bot needs the permission *and* a higher
// top role than its target. Saying so beats relaying a bare 50013.
function outranked(member: GuildMember, verb: string, permission: string): ToolResponse {
  return {
    content: [{
      type: "text",
      text: `Cannot ${verb} ${member.user.tag} (${member.id}): the bot's highest role must be above theirs and it needs the ${permission} permission.`
    }],
    isError: true
  };
}

export async function kickMemberHandler(
  args: unknown,
  context: ToolContext
): Promise<ToolResponse> {
  const { guildId, userId, reason } = KickMemberSchema.parse(args);
  try {
    if (!context.client.isReady()) return notLoggedIn();
    const guild = await context.client.guilds.fetch(guildId);
    const member = await guild.members.fetch(userId);
    if (!member.kickable) return outranked(member, "kick", "Kick Members");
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
    if (!context.client.isReady()) return notLoggedIn();
    const guild = await context.client.guilds.fetch(guildId);
    // A user can be banned without being a member, so a failed fetch is not fatal --
    // it only means the rank check has to be skipped.
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member && !member.bannable) return outranked(member, "ban", "Ban Members");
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
    if (!context.client.isReady()) return notLoggedIn();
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
    if (!context.client.isReady()) return notLoggedIn();
    const guild = await context.client.guilds.fetch(guildId);
    const member = await guild.members.fetch(userId);
    if (!member.moderatable) return outranked(member, "time out", "Moderate Members");
    const tag = member.user.tag;
    // null clears an active timeout; any other value is a duration in milliseconds.
    await member.timeout(durationMinutes === 0 ? null : durationMinutes * 60_000, reason || "Timeout set via API");
    return {
      content: [{
        type: "text",
        text: durationMinutes === 0
          ? `Successfully cleared the timeout on ${tag} (${userId})`
          : `Successfully timed out ${tag} (${userId}) for ${durationMinutes} minute(s)`
      }]
    };
  } catch (error) {
    return handleDiscordError(error);
  }
}
