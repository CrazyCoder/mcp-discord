import {
  kickMemberHandler,
  banMemberHandler,
  unbanMemberHandler,
  timeoutMemberHandler
} from './moderation.js';
import { ToolContext } from './types.js';

jest.mock('../errorHandler', () => ({
  handleDiscordError: jest.fn((error) => ({
    content: [{ type: 'text', text: `Error: ${error.message || 'Unknown error'}` }],
    isError: true
  }))
}));

describe('moderation', () => {
  let mockClient: any;
  let mockGuild: any;
  let mockMember: any;
  let context: ToolContext;

  const GUILD = '111';
  const USER = '222';

  beforeEach(() => {
    mockMember = {
      id: USER,
      user: { tag: 'target#0001' },
      kickable: true,
      bannable: true,
      moderatable: true,
      kick: jest.fn().mockResolvedValue(undefined),
      timeout: jest.fn().mockResolvedValue(undefined)
    };

    mockGuild = {
      members: {
        fetch: jest.fn().mockResolvedValue(mockMember),
        ban: jest.fn().mockResolvedValue(undefined),
        unban: jest.fn().mockResolvedValue(undefined)
      }
    };

    mockClient = {
      isReady: jest.fn(() => true),
      guilds: { fetch: jest.fn().mockResolvedValue(mockGuild) }
    };

    context = { client: mockClient };
  });

  describe('kickMemberHandler', () => {
    test('kicks a kickable member with the given reason', async () => {
      const res = await kickMemberHandler({ guildId: GUILD, userId: USER, reason: 'spam' }, context);
      expect(mockMember.kick).toHaveBeenCalledWith('spam');
      expect(res.isError).toBeUndefined();
      expect(res.content[0].text).toContain('target#0001');
    });

    test('refuses when the member is not kickable', async () => {
      mockMember.kickable = false;
      const res = await kickMemberHandler({ guildId: GUILD, userId: USER }, context);
      expect(mockMember.kick).not.toHaveBeenCalled();
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain('highest role');
    });

    test('reports when the client is not logged in', async () => {
      mockClient.isReady.mockReturnValue(false);
      const res = await kickMemberHandler({ guildId: GUILD, userId: USER }, context);
      expect(res.isError).toBe(true);
      expect(mockClient.guilds.fetch).not.toHaveBeenCalled();
    });
  });

  describe('banMemberHandler', () => {
    test('bans a bannable member and passes deleteMessageSeconds through', async () => {
      const res = await banMemberHandler(
        { guildId: GUILD, userId: USER, deleteMessageSeconds: 3600, reason: 'raid' },
        context
      );
      expect(mockGuild.members.ban).toHaveBeenCalledWith(USER, { reason: 'raid', deleteMessageSeconds: 3600 });
      expect(res.isError).toBeUndefined();
    });

    test('omits deleteMessageSeconds when it was not supplied', async () => {
      await banMemberHandler({ guildId: GUILD, userId: USER }, context);
      expect(mockGuild.members.ban).toHaveBeenCalledWith(USER, { reason: 'Banned via API' });
    });

    test('bans a user who is not a member of the server', async () => {
      mockGuild.members.fetch.mockRejectedValue(new Error('Unknown Member'));
      const res = await banMemberHandler({ guildId: GUILD, userId: USER }, context);
      expect(mockGuild.members.ban).toHaveBeenCalled();
      expect(res.isError).toBeUndefined();
    });

    test('refuses when the member is not bannable', async () => {
      mockMember.bannable = false;
      const res = await banMemberHandler({ guildId: GUILD, userId: USER }, context);
      expect(mockGuild.members.ban).not.toHaveBeenCalled();
      expect(res.isError).toBe(true);
    });

    test('rejects a deleteMessageSeconds above the 7 day limit', async () => {
      await expect(
        banMemberHandler({ guildId: GUILD, userId: USER, deleteMessageSeconds: 604801 }, context)
      ).rejects.toThrow();
    });
  });

  describe('unbanMemberHandler', () => {
    test('unbans the user', async () => {
      const res = await unbanMemberHandler({ guildId: GUILD, userId: USER, reason: 'appeal' }, context);
      expect(mockGuild.members.unban).toHaveBeenCalledWith(USER, 'appeal');
      expect(res.isError).toBeUndefined();
    });
  });

  describe('timeoutMemberHandler', () => {
    test('converts minutes to milliseconds', async () => {
      const res = await timeoutMemberHandler({ guildId: GUILD, userId: USER, durationMinutes: 10 }, context);
      expect(mockMember.timeout).toHaveBeenCalledWith(600000, 'Timeout set via API');
      expect(res.content[0].text).toContain('10 minute(s)');
    });

    test('clears the timeout when the duration is 0', async () => {
      const res = await timeoutMemberHandler({ guildId: GUILD, userId: USER, durationMinutes: 0 }, context);
      expect(mockMember.timeout).toHaveBeenCalledWith(null, 'Timeout set via API');
      expect(res.content[0].text).toContain('cleared');
    });

    test('refuses when the member is not moderatable', async () => {
      mockMember.moderatable = false;
      const res = await timeoutMemberHandler({ guildId: GUILD, userId: USER, durationMinutes: 5 }, context);
      expect(mockMember.timeout).not.toHaveBeenCalled();
      expect(res.isError).toBe(true);
    });

    test('rejects a duration beyond 28 days', async () => {
      await expect(
        timeoutMemberHandler({ guildId: GUILD, userId: USER, durationMinutes: 40321 }, context)
      ).rejects.toThrow();
    });
  });
});
