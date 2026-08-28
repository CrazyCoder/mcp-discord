import { GuildMember, PermissionsBitField } from "discord.js";
import { ToolContext, ToolResponse } from "./types.js";
import {
  ListRolesSchema,
  CreateRoleSchema,
  EditRoleSchema,
  DeleteRoleSchema,
  AssignRoleSchema,
  RemoveRoleSchema,
  ListMembersSchema,
  GetMemberSchema,
  SearchMembersSchema,
  ListRoleMembersSchema
} from "../schemas.js";
import { handleDiscordError } from "../errorHandler.js";
import { notLoggedIn } from "./responses.js";

// Shared member shape for every listing tool
function formatMember(member: GuildMember) {
  return {
    id: member.id,
    username: member.user.username,
    displayName: member.displayName,
    bot: member.user.bot,
    roles: member.roles.cache
      .filter(r => r.name !== "@everyone")
      .map(r => ({ id: r.id, name: r.name })),
    joinedAt: member.joinedAt
  };
}

// Every permission bit this discord.js can name. Discord assigns bits beyond these — bit 47 is
// live on guilds today — so a permission set rebuilt from names alone silently loses them.
const NAMED_PERMISSION_BITS = Object.values(PermissionsBitField.Flags)
  .reduce<bigint>((all, flag) => all | flag, BigInt(0));

// Bits set on a role that no name in this discord.js can express.
function unnameableBits(bits: bigint): bigint {
  return bits & ~NAMED_PERMISSION_BITS;
}

// Helper to resolve permission strings to bitfield. Rejects names it does not know: a role
// edit replaces the whole permission set, so a silently skipped typo removes a permission.
function resolvePermissions(perms: string[]): bigint {
  let bits = BigInt(0);
  const unknown: string[] = [];
  for (const perm of perms) {
    const flag = PermissionsBitField.Flags[perm as keyof typeof PermissionsBitField.Flags];
    if (flag === undefined) {
      unknown.push(perm);
    } else {
      bits |= flag;
    }
  }
  if (unknown.length > 0) {
    throw new Error(
      `Unknown permission flag(s): ${unknown.join(", ")}. ` +
      `Names are discord.js PascalCase, e.g. ManageRoles, ManageThreads, PinMessages.`
    );
  }
  return bits;
}

export async function listRolesHandler(
  args: unknown,
  context: ToolContext
): Promise<ToolResponse> {
  const { guildId } = ListRolesSchema.parse(args);
  try {
    if (!context.client.isReady()) return notLoggedIn();
    const guild = await context.client.guilds.fetch(guildId);
    const roles = await guild.roles.fetch();
    const formatted = roles
      .sort((a, b) => b.position - a.position)
      .map(role => {
        const unnamed = unnameableBits(role.permissions.bitfield);
        return {
          id: role.id,
          name: role.name,
          color: role.hexColor,
          position: role.position,
          hoist: role.hoist,
          mentionable: role.mentionable,
          managed: role.managed,
          memberCount: role.members.size,
          permissions: role.permissions.toArray(),
          permissionsRaw: role.permissions.bitfield.toString(),
          ...(unnamed !== BigInt(0) ? { unnamedPermissionBits: unnamed.toString() } : {})
        };
      });
    return {
      content: [{
        type: "text",
        text: JSON.stringify({ guildId, roleCount: formatted.length, roles: formatted }, null, 2)
      }]
    };
  } catch (error) {
    return handleDiscordError(error);
  }
}

export async function createRoleHandler(
  args: unknown,
  context: ToolContext
): Promise<ToolResponse> {
  const { guildId, name, color, hoist, mentionable, permissions, reason } = CreateRoleSchema.parse(args);
  try {
    if (!context.client.isReady()) return notLoggedIn();
    const guild = await context.client.guilds.fetch(guildId);
    const options: any = { name };
    if (color) options.color = color;
    if (typeof hoist === "boolean") options.hoist = hoist;
    if (typeof mentionable === "boolean") options.mentionable = mentionable;
    if (permissions) options.permissions = resolvePermissions(permissions);
    if (reason) options.reason = reason;
    const role = await guild.roles.create(options);
    return {
      content: [{
        type: "text",
        text: `Successfully created role "${name}" with ID: ${role.id}`
      }]
    };
  } catch (error) {
    return handleDiscordError(error);
  }
}

export async function editRoleHandler(
  args: unknown,
  context: ToolContext
): Promise<ToolResponse> {
  const { guildId, roleId, name, color, hoist, mentionable, permissions, position, reason } = EditRoleSchema.parse(args);
  try {
    if (!context.client.isReady()) return notLoggedIn();
    const guild = await context.client.guilds.fetch(guildId);
    const role = await guild.roles.fetch(roleId);
    if (!role) {
      return {
        content: [{ type: "text", text: `Cannot find role with ID: ${roleId}` }],
        isError: true
      };
    }
    const update: any = {};
    if (name) update.name = name;
    if (color) update.color = color;
    if (typeof hoist === "boolean") update.hoist = hoist;
    if (typeof mentionable === "boolean") update.mentionable = mentionable;
    // A role edit replaces the whole set, so carry over any bit this discord.js cannot name.
    if (permissions) {
      update.permissions =
        resolvePermissions(permissions) | unnameableBits(role.permissions.bitfield);
    }
    if (typeof position === "number") update.position = position;
    if (reason) update.reason = reason;
    await role.edit(update);
    return {
      content: [{
        type: "text",
        text: `Successfully edited role "${role.name}" (ID: ${roleId})`
      }]
    };
  } catch (error) {
    return handleDiscordError(error);
  }
}

export async function deleteRoleHandler(
  args: unknown,
  context: ToolContext
): Promise<ToolResponse> {
  const { guildId, roleId, reason } = DeleteRoleSchema.parse(args);
  try {
    if (!context.client.isReady()) return notLoggedIn();
    const guild = await context.client.guilds.fetch(guildId);
    const role = await guild.roles.fetch(roleId);
    if (!role) {
      return {
        content: [{ type: "text", text: `Cannot find role with ID: ${roleId}` }],
        isError: true
      };
    }
    const roleName = role.name;
    await role.delete(reason || "Role deleted via API");
    return {
      content: [{
        type: "text",
        text: `Successfully deleted role "${roleName}" (ID: ${roleId})`
      }]
    };
  } catch (error) {
    return handleDiscordError(error);
  }
}

export async function assignRoleHandler(
  args: unknown,
  context: ToolContext
): Promise<ToolResponse> {
  const { guildId, userId, roleId, reason } = AssignRoleSchema.parse(args);
  try {
    if (!context.client.isReady()) return notLoggedIn();
    const guild = await context.client.guilds.fetch(guildId);
    const member = await guild.members.fetch(userId);
    await member.roles.add(roleId, reason || "Role assigned via API");
    return {
      content: [{
        type: "text",
        text: `Successfully assigned role ${roleId} to member ${member.user.tag} (${userId})`
      }]
    };
  } catch (error) {
    return handleDiscordError(error);
  }
}

export async function removeRoleHandler(
  args: unknown,
  context: ToolContext
): Promise<ToolResponse> {
  const { guildId, userId, roleId, reason } = RemoveRoleSchema.parse(args);
  try {
    if (!context.client.isReady()) return notLoggedIn();
    const guild = await context.client.guilds.fetch(guildId);
    const member = await guild.members.fetch(userId);
    await member.roles.remove(roleId, reason || "Role removed via API");
    return {
      content: [{
        type: "text",
        text: `Successfully removed role ${roleId} from member ${member.user.tag} (${userId})`
      }]
    };
  } catch (error) {
    return handleDiscordError(error);
  }
}

export async function listMembersHandler(
  args: unknown,
  context: ToolContext
): Promise<ToolResponse> {
  const { guildId, limit, after } = ListMembersSchema.parse(args);
  try {
    if (!context.client.isReady()) return notLoggedIn();
    const guild = await context.client.guilds.fetch(guildId);
    const fetchOptions: { limit: number; after?: string } = { limit };
    if (after) fetchOptions.after = after;
    const members = await guild.members.list(fetchOptions);
    const formatted = members.map(formatMember);
    return {
      content: [{
        type: "text",
        text: JSON.stringify({ guildId, memberCount: formatted.length, members: formatted }, null, 2)
      }]
    };
  } catch (error) {
    return handleDiscordError(error);
  }
}

export async function getMemberHandler(
  args: unknown,
  context: ToolContext
): Promise<ToolResponse> {
  const { guildId, userId } = GetMemberSchema.parse(args);
  try {
    if (!context.client.isReady()) return notLoggedIn();
    const guild = await context.client.guilds.fetch(guildId);
    const member = await guild.members.fetch(userId);
    const formatted = {
      ...formatMember(member),
      nickname: member.nickname,
      avatar: member.displayAvatarURL()
    };
    return {
      content: [{
        type: "text",
        text: JSON.stringify(formatted, null, 2)
      }]
    };
  } catch (error) {
    return handleDiscordError(error);
  }
}

export async function searchMembersHandler(
  args: unknown,
  context: ToolContext
): Promise<ToolResponse> {
  const { guildId, query, limit } = SearchMembersSchema.parse(args);
  try {
    if (!context.client.isReady()) return notLoggedIn();
    const guild = await context.client.guilds.fetch(guildId);
    const members = await guild.members.search({ query, limit });
    const formatted = members.map(formatMember);
    return {
      content: [{
        type: "text",
        text: JSON.stringify({ guildId, query, matchCount: formatted.length, members: formatted }, null, 2)
      }]
    };
  } catch (error) {
    return handleDiscordError(error);
  }
}

export async function listRoleMembersHandler(
  args: unknown,
  context: ToolContext
): Promise<ToolResponse> {
  const { guildId, roleId } = ListRoleMembersSchema.parse(args);
  try {
    if (!context.client.isReady()) return notLoggedIn();
    const guild = await context.client.guilds.fetch(guildId);
    const role = await guild.roles.fetch(roleId);
    if (!role) {
      return {
        content: [{ type: "text", text: `Cannot find role with ID: ${roleId}` }],
        isError: true
      };
    }
    // role.members reads the member cache, which starts empty -- without a full fetch
    // the result is silently wrong (zero members). Once populated the gateway keeps it
    // current, so a second call on the same session skips the round trip.
    if (guild.members.cache.size < guild.memberCount) {
      await guild.members.fetch();
    }
    const formatted = role.members.map(formatMember);
    return {
      content: [{
        type: "text",
        text: JSON.stringify({
          guildId,
          role: { id: role.id, name: role.name, position: role.position },
          memberCount: formatted.length,
          members: formatted
        }, null, 2)
      }]
    };
  } catch (error) {
    return handleDiscordError(error);
  }
}
