import { PermissionsBitField } from 'discord.js';
import { listRolesHandler, createRoleHandler, editRoleHandler } from './roles.js';
import { ToolContext } from './types.js';

jest.mock('../errorHandler', () => ({
  handleDiscordError: jest.fn((error) => ({
    content: [{ type: 'text', text: `Error: ${error.message || 'Unknown error'}` }],
    isError: true
  }))
}));

const GUILD = '111';
const ROLE = '222';

// Discord assigns permission bits that discord.js does not name (bit 47 is live on this
// guild's @everyone). A role edit must not silently drop them.
const UNNAMED_BIT = 1n << 47n;

function roleCollection(items: any[]): any {
  return {
    sort: (fn: (a: any, b: any) => number) => roleCollection([...items].sort(fn)),
    map: Array.prototype.map.bind(items)
  };
}

function makeRole(overrides: Partial<any> = {}) {
  return {
    id: ROLE,
    name: 'Mod',
    hexColor: '#3498db',
    position: 1,
    hoist: false,
    mentionable: false,
    managed: false,
    members: { size: 0 },
    permissions: new PermissionsBitField(PermissionsBitField.Flags.ManageMessages),
    edit: jest.fn().mockResolvedValue(undefined),
    ...overrides
  };
}

function makeContext(guild: any): ToolContext {
  return {
    client: { isReady: () => true, guilds: { fetch: jest.fn().mockResolvedValue(guild) } }
  } as unknown as ToolContext;
}

describe('listRolesHandler reports permissions', () => {
  it('returns the permission names and the raw bitfield for each role', async () => {
    const role = makeRole({
      permissions: new PermissionsBitField(
        PermissionsBitField.Flags.ManageMessages | PermissionsBitField.Flags.PinMessages
      )
    });
    const guild = { roles: { fetch: jest.fn().mockResolvedValue(roleCollection([role])) } };

    const res = await listRolesHandler({ guildId: GUILD }, makeContext(guild));
    const payload = JSON.parse(res.content[0].text as string);

    expect(payload.roles[0].permissions).toEqual(
      expect.arrayContaining(['ManageMessages', 'PinMessages'])
    );
    expect(payload.roles[0].permissionsRaw).toBe(
      (
        PermissionsBitField.Flags.ManageMessages | PermissionsBitField.Flags.PinMessages
      ).toString()
    );
  });

  it('flags bits that this discord.js cannot name', async () => {
    const role = makeRole({
      permissions: new PermissionsBitField(PermissionsBitField.Flags.ViewChannel | UNNAMED_BIT)
    });
    const guild = { roles: { fetch: jest.fn().mockResolvedValue(roleCollection([role])) } };

    const res = await listRolesHandler({ guildId: GUILD }, makeContext(guild));
    const payload = JSON.parse(res.content[0].text as string);

    expect(payload.roles[0].unnamedPermissionBits).toBe(UNNAMED_BIT.toString());
  });

  it('omits unnamedPermissionBits when every bit is nameable', async () => {
    const guild = { roles: { fetch: jest.fn().mockResolvedValue(roleCollection([makeRole()])) } };

    const res = await listRolesHandler({ guildId: GUILD }, makeContext(guild));
    const payload = JSON.parse(res.content[0].text as string);

    expect(payload.roles[0]).not.toHaveProperty('unnamedPermissionBits');
  });
});

describe('unknown permission names are rejected, not dropped', () => {
  it('editRoleHandler refuses a misspelled flag and does not edit the role', async () => {
    const role = makeRole();
    const guild = { roles: { fetch: jest.fn().mockResolvedValue(role) } };

    const res = await editRoleHandler(
      { guildId: GUILD, roleId: ROLE, permissions: ['ManageRoles', 'PinMesages'] },
      makeContext(guild)
    );

    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('PinMesages');
    expect(role.edit).not.toHaveBeenCalled();
  });

  it('createRoleHandler refuses a misspelled flag and does not create the role', async () => {
    const create = jest.fn();
    const guild = { roles: { create } };

    const res = await createRoleHandler(
      { guildId: GUILD, name: 'test', permissions: ['NotARealPermission'] },
      makeContext(guild)
    );

    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('NotARealPermission');
    expect(create).not.toHaveBeenCalled();
  });
});

describe('editRoleHandler preserves unnameable bits', () => {
  it('sends exactly the named bits when the role holds none', async () => {
    const role = makeRole({
      permissions: new PermissionsBitField(PermissionsBitField.Flags.ViewChannel)
    });
    const guild = { roles: { fetch: jest.fn().mockResolvedValue(role) } };

    await editRoleHandler(
      { guildId: GUILD, roleId: ROLE, permissions: ['ViewChannel', 'SendMessages'] },
      makeContext(guild)
    );

    expect(role.edit.mock.calls[0][0].permissions).toBe(
      PermissionsBitField.Flags.ViewChannel | PermissionsBitField.Flags.SendMessages
    );
  });

  it('keeps a bit discord.js cannot name when replacing the permission set', async () => {
    const role = makeRole({
      permissions: new PermissionsBitField(PermissionsBitField.Flags.ViewChannel | UNNAMED_BIT)
    });
    const guild = { roles: { fetch: jest.fn().mockResolvedValue(role) } };

    await editRoleHandler(
      { guildId: GUILD, roleId: ROLE, permissions: ['ViewChannel', 'SendMessages'] },
      makeContext(guild)
    );

    expect(role.edit).toHaveBeenCalledTimes(1);
    const sent = role.edit.mock.calls[0][0].permissions as bigint;
    expect(sent & UNNAMED_BIT).toBe(UNNAMED_BIT);
    expect(sent & PermissionsBitField.Flags.SendMessages).toBe(
      PermissionsBitField.Flags.SendMessages
    );
  });
});
