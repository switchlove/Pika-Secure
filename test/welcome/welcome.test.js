import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import { bustSrcRequireCache } from '../helpers/moduleCache.js';

const require = createRequire(import.meta.url);

let logger;
let welcome;

beforeEach(() => {
  bustSrcRequireCache(require);
  logger = require('../../src/utils/logger.js');
  logger.warn = vi.fn();
  welcome = require('../../src/welcome/welcome.js');
});

function makeClient(fetchImpl) {
  return { channels: { fetch: vi.fn(fetchImpl) } };
}

function makeChannel({ isTextBased = true, sendResolves = true } = {}) {
  return {
    isTextBased: () => isTextBased,
    send: sendResolves
      ? vi.fn().mockResolvedValue(undefined)
      : vi.fn().mockRejectedValue(new Error('send failed')),
  };
}

describe('welcome.renderMessage', () => {
  it('falls back to the default message when no template is set', () => {
    expect(welcome.renderMessage(undefined, { id: '123' })).toBe('Welcome <@123>! 🎉');
    expect(welcome.renderMessage(null, { id: '123' })).toBe('Welcome <@123>! 🎉');
  });

  it('substitutes {user} in a custom template', () => {
    expect(welcome.renderMessage('gm {user} 👋', { id: '456' })).toBe('gm <@456> 👋');
  });

  it('substitutes every occurrence of {user}', () => {
    expect(welcome.renderMessage('{user} {user}', { id: '789' })).toBe('<@789> <@789>');
  });
});

function emoji(name, id, animated = false) {
  return { name, id, toString: () => `<${animated ? 'a' : ''}:${name}:${id}>` };
}

// Minimal Collection stand-in: discord.js caches expose .find().
function cache(...emojis) {
  return { find: (fn) => emojis.find(fn) };
}

describe('welcome.resolveEmojis', () => {
  it('resolves a shortcode from the guild cache', () => {
    const guild = { emojis: { cache: cache(emoji('wave', '1')) } };
    expect(welcome.resolveEmojis('hi :wave:!', {}, guild)).toEqual({
      text: 'hi <:wave:1>!',
      unresolved: [],
    });
  });

  it('falls back to application emojis, then other guilds', () => {
    const client = {
      application: { emojis: { cache: cache(emoji('Pokeball', '2')) } },
      emojis: { cache: cache(emoji('pikachu_wave', '3', true)) },
    };
    expect(welcome.resolveEmojis(':pikachu_wave: :Pokeball:', client, {}).text).toBe(
      '<a:pikachu_wave:3> <:Pokeball:2>',
    );
  });

  it('prefers the guild emoji over other sources', () => {
    const client = { emojis: { cache: cache(emoji('wave', 'other')) } };
    const guild = { emojis: { cache: cache(emoji('wave', 'local')) } };
    expect(welcome.resolveEmojis(':wave:', client, guild).text).toBe('<:wave:local>');
  });

  it('falls back to a case-insensitive match', () => {
    const guild = { emojis: { cache: cache(emoji('Pokeball', '9')) } };
    expect(welcome.resolveEmojis(':pokeball:', {}, guild).text).toBe('<:Pokeball:9>');
  });

  it('leaves existing emoji tags untouched', () => {
    const guild = { emojis: { cache: cache(emoji('wave', '1')) } };
    expect(welcome.resolveEmojis('<:wave:555> <a:wave:666>', {}, guild).text).toBe(
      '<:wave:555> <a:wave:666>',
    );
  });

  it('leaves unknown shortcodes as text and reports them once', () => {
    expect(welcome.resolveEmojis(':nope: :nope: :x:', {}, {})).toEqual({
      text: ':nope: :nope: :x:',
      unresolved: ['nope'],
    });
  });

  it('works with no client or guild', () => {
    expect(welcome.resolveEmojis(':wave:', undefined, undefined).unresolved).toEqual(['wave']);
  });
});

describe('welcome.renderMessage emoji resolution', () => {
  it("resolves shortcodes using the member's guild and client", () => {
    const member = {
      id: '1',
      guild: { emojis: { cache: cache(emoji('wave', '42')) } },
      client: {},
    };
    expect(welcome.renderMessage('A wild {user} appeared! :wave:', member)).toBe(
      'A wild <@1> appeared! <:wave:42>',
    );
  });
});

describe('welcome.send', () => {
  it('fetches application emojis before sending', async () => {
    const channel = makeChannel();
    const appEmojis = cache(emoji('Pokeball', '7'));
    const client = {
      channels: { fetch: vi.fn().mockResolvedValue(channel) },
      application: { emojis: { cache: appEmojis, fetch: vi.fn().mockResolvedValue(undefined) } },
    };
    const member = { id: 'u', client, guild: {} };

    await welcome.send(
      client,
      { welcome_channel_id: 'c', welcome_message: '{user} :Pokeball:' },
      member,
    );

    expect(client.application.emojis.fetch).toHaveBeenCalled();
    expect(channel.send).toHaveBeenCalledWith(
      expect.objectContaining({ content: '<@u> <:Pokeball:7>' }),
    );
  });

  it('still sends when the application emoji fetch fails', async () => {
    const channel = makeChannel();
    const client = {
      channels: { fetch: vi.fn().mockResolvedValue(channel) },
      application: { emojis: { fetch: vi.fn().mockRejectedValue(new Error('nope')) } },
    };

    await welcome.send(client, { welcome_channel_id: 'c' }, { id: 'u' });

    expect(logger.warn).toHaveBeenCalledWith('Failed to fetch application emojis:', 'nope');
    expect(channel.send).toHaveBeenCalled();
  });

  it('no-ops when welcome_channel_id is not configured', async () => {
    const client = makeClient();
    await welcome.send(client, {}, { id: '1' });
    expect(client.channels.fetch).not.toHaveBeenCalled();
  });

  it('sends the rendered message when the channel is text-based', async () => {
    const channel = makeChannel();
    const client = makeClient(() => Promise.resolve(channel));

    await welcome.send(client, { welcome_channel_id: 'chan-1' }, { id: 'user-1' });

    expect(client.channels.fetch).toHaveBeenCalledWith('chan-1');
    expect(channel.send).toHaveBeenCalledWith({
      content: 'Welcome <@user-1>! 🎉',
      allowedMentions: { parse: ['users'] },
    });
  });

  it('restricts allowed mentions to users, preventing an admin-set template from pinging @everyone/roles', async () => {
    const channel = makeChannel();
    const client = makeClient(() => Promise.resolve(channel));

    await welcome.send(
      client,
      { welcome_channel_id: 'chan-1', welcome_message: '@everyone welcome {user}!' },
      { id: 'user-1' },
    );

    expect(channel.send).toHaveBeenCalledWith({
      content: '@everyone welcome <@user-1>!',
      allowedMentions: { parse: ['users'] },
    });
  });

  it('uses a configured custom message template', async () => {
    const channel = makeChannel();
    const client = makeClient(() => Promise.resolve(channel));

    await welcome.send(
      client,
      { welcome_channel_id: 'chan-1', welcome_message: 'hey {user}!' },
      { id: 'user-1' },
    );

    expect(channel.send).toHaveBeenCalledWith({
      content: 'hey <@user-1>!',
      allowedMentions: { parse: ['users'] },
    });
  });

  it('does not send when the channel is not text-based', async () => {
    const channel = makeChannel({ isTextBased: false });
    const client = makeClient(() => Promise.resolve(channel));

    await welcome.send(client, { welcome_channel_id: 'chan-1' }, { id: 'user-1' });

    expect(channel.send).not.toHaveBeenCalled();
  });

  it('does not throw when the channel fetch resolves to null/undefined', async () => {
    const client = makeClient(() => Promise.resolve(null));
    await expect(
      welcome.send(client, { welcome_channel_id: 'chan-1' }, { id: 'user-1' }),
    ).resolves.toBeUndefined();
  });

  it('swallows a rejected channel fetch and logs a warning', async () => {
    const client = makeClient(() => Promise.reject(new Error('no access')));

    await expect(
      welcome.send(client, { welcome_channel_id: 'chan-1' }, { id: 'user-1' }),
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith('Failed to send welcome message:', 'no access');
  });

  it('swallows a rejected channel.send and logs a warning', async () => {
    const channel = makeChannel({ sendResolves: false });
    const client = makeClient(() => Promise.resolve(channel));

    await expect(
      welcome.send(client, { welcome_channel_id: 'chan-1' }, { id: 'user-1' }),
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith('Failed to send welcome message:', 'send failed');
  });
});
