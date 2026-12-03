const logger = require('../utils/logger');

const DEFAULT_MESSAGE = 'Welcome {user}! 🎉';

// `:name:` not already part of a `<:name:id>` / `<a:name:id>` emoji tag.
const SHORTCODE_RE = /(?<!<a?):([\w~]{2,32}):(?!\d+>)/g;

let appEmojisFetched = false;

// Application emojis (uploaded to the bot in the Developer Portal) are not
// sent over the gateway, so fetch them once to populate the cache.
async function ensureAppEmojis(client) {
  if (appEmojisFetched || !client?.application?.emojis?.fetch) return;
  try {
    await client.application.emojis.fetch();
    appEmojisFetched = true;
  } catch (err) {
    logger.warn('Failed to fetch application emojis:', err.message);
  }
}

function findIn(cache, name) {
  if (!cache) return undefined;
  const lower = name.toLowerCase();
  return cache.find((e) => e.name === name) ?? cache.find((e) => e.name?.toLowerCase() === lower);
}

/**
 * Replace `:name:` shortcodes with real custom emojis the bot can use.
 * Lookup order: this guild, application emojis, any other guild the bot is in.
 * Unmatched shortcodes are left untouched and reported in `unresolved`.
 */
function resolveEmojis(text, client, guild) {
  const unresolved = [];
  if (!text) return { text, unresolved };
  const caches = [guild?.emojis?.cache, client?.application?.emojis?.cache, client?.emojis?.cache];
  const out = text.replace(SHORTCODE_RE, (match, name) => {
    for (const cache of caches) {
      const emoji = findIn(cache, name);
      if (emoji) return emoji.toString();
    }
    if (!unresolved.includes(name)) unresolved.push(name);
    return match;
  });
  return { text: out, unresolved };
}

function renderMessage(template, member) {
  const withUser = (template || DEFAULT_MESSAGE).replaceAll('{user}', `<@${member.id}>`);
  return resolveEmojis(withUser, member.client, member.guild).text;
}

async function send(client, guildConfig, member) {
  if (!guildConfig.welcome_channel_id) return;
  try {
    await ensureAppEmojis(client);
    const channel = await client.channels.fetch(guildConfig.welcome_channel_id);
    if (channel && channel.isTextBased()) {
      await channel.send({
        content: renderMessage(guildConfig.welcome_message, member),
        allowedMentions: { parse: ['users'] },
      });
    }
  } catch (err) {
    logger.warn('Failed to send welcome message:', err.message);
  }
}

module.exports = { send, renderMessage, resolveEmojis, ensureAppEmojis, DEFAULT_MESSAGE };
