import { searchMembersHandler, listRoleMembersHandler } from './roles.js';
import { getChannelPermissionsHandler } from './channel.js';
import { ToolContext } from './types.js';

jest.mock('../errorHandler', () => ({
  handleDiscordError: jest.fn((error) => ({
    content: [{ type: 'text', text: `Error: ${error.message || 'Unknown error'}` }],
    isError: true
  }))
}));

const GUILD = '111';
const ROLE = '333';

// Stand-in for a discord.js Collection: the handlers rely on map/filter, which a plain Map lacks.
function collection<T>(items: T[]): any {
  return {
    map: Array.prototype.map.bind(items),
    filter: (fn: (item: T) => boolean) => collection(items.filter(fn))
  };
}

function makeMember(id: string, username: string) {
  return {
    id,
    user: { username, bot: false },
    displayName: username,
    joinedAt: new Date('2026-01-01T00:00:00Z'),
    roles: { cache: collection([{ id: '999', name: '@everyone' }]) }
  };
}

describe('searchMembersHandler', () => {
  let mockClient: any;
  let mockGuild: any;
  let context: ToolContext;

  beforeEach(() => {
    mockGuild = { members: { search: jest.fn() } };
    mockClient = {
      isReady: jest.fn(() => true),
      guilds: { fetch: jest.fn().mockResolvedValue(mockGuild) }
    };
    context = { client: mockClient };
  });

  test('passes query and default limit to the member search', async () => {
    mockGuild.members.search.mockResolvedValue(collection([]));
    const res = await searchMembersHandler({ guildId: GUILD, query: 'flo' }, context);
    expect(mockGuild.members.search).toHaveBeenCalledWith({ query: 'flo', limit: 25 });
    expect(res.isError).toBeUndefined();
  });

  test('reports every match', async () => {
    mockGuild.members.search.mockResolvedValue(
      collection([makeMember('1', 'flou_'), makeMember('2', 'floppypants')])
    );

    const res = await searchMembersHandler({ guildId: GUILD, query: 'flo' }, context);
    const payload = JSON.parse(res.content[0].text);
    expect(payload.matchCount).toBe(2);
    expect(payload.members.map((m: any) => m.username)).toEqual(['flou_', 'floppypants']);
  });

  test('rejects an empty query', async () => {
    await expect(searchMembersHandler({ guildId: GUILD, query: '' }, context)).rejects.toThrow();
  });
});

describe('listRoleMembersHandler', () => {
  let mockClient: any;
  let mockGuild: any;
  let mockRole: any;
  let context: ToolContext;

  beforeEach(() => {
    const holders = [makeMember('1', 'diirge.')];
    mockRole = { id: ROLE, name: 'Mod', position: 1, members: collection(holders) };
    mockGuild = {
      memberCount: 10,
      roles: { fetch: jest.fn().mockResolvedValue(mockRole) },
      members: { cache: { size: 0 }, fetch: jest.fn().mockResolvedValue(new Map()) }
    };
    mockClient = {
      isReady: jest.fn(() => true),
      guilds: { fetch: jest.fn().mockResolvedValue(mockGuild) }
    };
    context = { client: mockClient };
  });

  test('populates the member cache before reading role.members', async () => {
    const res = await listRoleMembersHandler({ guildId: GUILD, roleId: ROLE }, context);
    expect(mockGuild.members.fetch).toHaveBeenCalled();
    const payload = JSON.parse(res.content[0].text);
    expect(payload.memberCount).toBe(1);
    expect(payload.role.name).toBe('Mod');
  });

  test('skips the fetch when the cache already holds every member', async () => {
    mockGuild.members.cache.size = 10;
    const res = await listRoleMembersHandler({ guildId: GUILD, roleId: ROLE }, context);
    expect(mockGuild.members.fetch).not.toHaveBeenCalled();
    expect(JSON.parse(res.content[0].text).memberCount).toBe(1);
  });

  test('reports an unknown role', async () => {
    mockGuild.roles.fetch.mockResolvedValue(null);
    const res = await listRoleMembersHandler({ guildId: GUILD, roleId: ROLE }, context);
    expect(res.isError).toBe(true);
    expect(mockGuild.members.fetch).not.toHaveBeenCalled();
  });
});

describe('getChannelPermissionsHandler', () => {
  let mockClient: any;
  let mockChannel: any;
  let mockRole: any;
  let context: ToolContext;

  beforeEach(() => {
    mockRole = { id: ROLE, name: 'Mod' };
    const overwrites = [
      { id: ROLE, type: 0, allow: { toArray: () => ['ViewChannel'] }, deny: { toArray: () => [] } }
    ];
    mockChannel = {
      name: 'moderator-only',
      parentId: null,
      permissionOverwrites: { cache: collection(overwrites) },
      guild: {
        roles: { cache: new Map([[ROLE, mockRole]]) },
        members: { fetch: jest.fn().mockRejectedValue(new Error('Unknown Member')) }
      },
      permissionsFor: jest.fn(() => ({ toArray: () => ['ViewChannel', 'SendMessages'] }))
    };
    mockClient = {
      isReady: jest.fn(() => true),
      channels: { fetch: jest.fn().mockResolvedValue(mockChannel) }
    };
    context = { client: mockClient };
  });

  test('reports the overwrites and labels roles by name', async () => {
    const res = await getChannelPermissionsHandler({ channelId: '444' }, context);
    const payload = JSON.parse(res.content[0].text);
    expect(payload.overwrites).toHaveLength(1);
    expect(payload.overwrites[0]).toMatchObject({ id: ROLE, type: 'role', name: 'Mod', allow: ['ViewChannel'] });
    expect(payload.effective).toBeUndefined();
  });

  test('adds effective permissions when a target is given', async () => {
    const res = await getChannelPermissionsHandler({ channelId: '444', targetId: ROLE }, context);
    const payload = JSON.parse(res.content[0].text);
    expect(payload.effective).toMatchObject({ id: ROLE, name: 'Mod' });
    expect(payload.effective.permissions).toContain('SendMessages');
  });

  test('reports a target that is neither a role nor a member', async () => {
    const res = await getChannelPermissionsHandler({ channelId: '444', targetId: 'nope' }, context);
    expect(res.isError).toBe(true);
  });

  test('rejects a channel type without overwrites', async () => {
    mockClient.channels.fetch.mockResolvedValue({ name: 'dm' });
    const res = await getChannelPermissionsHandler({ channelId: '444' }, context);
    expect(res.isError).toBe(true);
  });
});
