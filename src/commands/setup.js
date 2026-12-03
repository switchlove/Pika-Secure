const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  EmbedBuilder,
  ChannelType,
  MessageFlags,
  GuildVerificationLevel,
} = require('discord.js');
const { getGuildConfig, updateGuildConfig } = require('../database/guildConfig');
const { insertAuditLog, queryAuditLog } = require('../database/auditLog');
const { findFlagged } = require('../database/pendingVerifications');
const { MAX_DETECTION_WINDOW_SECONDS } = require('../database/raidSignalEvents');
const { canManageBot, isTrueAdmin } = require('../utils/permissions');
const {
  buildGateMessagePayload,
  buildHoneypotBaitPayload,
  syncChannelPermissions,
  syncHoneypotPermissions,
  revokeVerificationChannelPermissions,
  revokeHoneypotPermissions,
  refreshGateMessage,
  HONEYPOT_BAIT_EMOJI,
  DEFAULT_HONEYPOT_BAIT_MESSAGE,
} = require('../verification/quarantine');
const {
  DEFAULT_MESSAGE: DEFAULT_WELCOME_MESSAGE,
  resolveEmojis,
  ensureAppEmojis,
} = require('../welcome/welcome');
const { flaggedListEmbed, auditLogListEmbed } = require('../modlog/embeds');
const logger = require('../utils/logger');

const data = new SlashCommandBuilder()
  .setName('setup')
  .setDescription('Configure PikaSecure for this server')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setDMPermission(false)
  .addSubcommand((sub) =>
    sub
      .setName('roles')
      .setDescription('Set the unverified and (optionally) verified roles')
      .addRoleOption((opt) =>
        opt
          .setName('unverified')
          .setDescription('Role assigned to unverified members')
          .setRequired(true),
      )
      .addRoleOption((opt) =>
        opt
          .setName('verified')
          .setDescription('Role assigned once verified (optional)')
          .setRequired(false),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('channels')
      .setDescription('Set the verification and mod-log channels')
      .addChannelOption((opt) =>
        opt
          .setName('verification')
          .setDescription('Channel where the verify gate is posted')
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true),
      )
      .addChannelOption((opt) =>
        opt
          .setName('modlog')
          .setDescription('Channel where security events are logged')
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('thresholds')
      .setDescription('Tune risk thresholds and timeouts')
      .addIntegerOption((opt) =>
        opt
          .setName('timeout_minutes')
          .setDescription('Minutes before an unverified member is auto-kicked')
          .setMinValue(1),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('min_account_age_days')
          .setDescription('Accounts younger than this (days) are treated as riskier')
          .setMinValue(0),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('join_burst_count')
          .setDescription('Joins within the burst window that count as a raid pattern')
          .setMinValue(1),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('join_burst_window_seconds')
          .setDescription('Length of the join-burst window, in seconds')
          .setMinValue(1)
          .setMaxValue(MAX_DETECTION_WINDOW_SECONDS),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('captcha_risk_threshold')
          .setDescription('Risk score (0-100) at/above which captcha is required')
          .setMinValue(0)
          .setMaxValue(100),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('max_captcha_attempts')
          .setDescription('Failed captcha attempts allowed before flagging for review')
          .setMinValue(1),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('hard_captcha_risk_threshold')
          .setDescription('Risk score (0-100) at/above which the harder captcha variant is used')
          .setMinValue(0)
          .setMaxValue(100),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('avatar_reuse_count_threshold')
          .setDescription(
            'Times the same avatar can be seen in the reuse window before it counts as risky',
          )
          .setMinValue(1),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('avatar_reuse_window_seconds')
          .setDescription('Length of the avatar-reuse detection window, in seconds')
          .setMinValue(1)
          .setMaxValue(MAX_DETECTION_WINDOW_SECONDS),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('avatar_hamming_threshold')
          .setDescription(
            'Max bit-difference (0-64) between avatars to treat them as near-duplicates',
          )
          .setMinValue(0)
          .setMaxValue(64),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('username_similarity_count')
          .setDescription(
            'Similar usernames within the window before it counts as a coordinated raid',
          )
          .setMinValue(1),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('username_similarity_window')
          .setDescription('Length of the username-similarity detection window, in seconds')
          .setMinValue(1)
          .setMaxValue(MAX_DETECTION_WINDOW_SECONDS),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('username_similarity_distance')
          .setDescription('Max edit distance between (normalized) usernames to count as similar')
          .setMinValue(0),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('fast_solve_count')
          .setDescription('Suspiciously fast captcha solves within the window before flagging')
          .setMinValue(1),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('fast_solve_window_seconds')
          .setDescription('Length of the fast-solve detection window, in seconds')
          .setMinValue(1)
          .setMaxValue(MAX_DETECTION_WINDOW_SECONDS),
      )
      .addStringOption((opt) =>
        opt
          .setName('captcha_type')
          .setDescription('Which captcha challenge to present (hard difficulty always uses image)')
          .addChoices(
            { name: 'Image (text)', value: 'image' },
            { name: 'Math question', value: 'math' },
            { name: 'Random (mix of both)', value: 'random' },
          ),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('raid_lockdown_join_count')
          .setDescription('Extreme burst count that triggers a lockdown. 0 disables it.')
          .setMinValue(0),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('raid_lockdown_duration_minutes')
          .setDescription('How long a triggered lockdown holds before auto-reverting')
          .setMinValue(1),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('welcome')
      .setDescription(
        'Set the channel (and optional message) posted when a member passes verification',
      )
      .addChannelOption((opt) =>
        opt
          .setName('channel')
          .setDescription('Channel where the welcome message is posted')
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true),
      )
      .addStringOption((opt) =>
        opt
          .setName('message')
          .setDescription('Custom welcome text — use {user} to mention the new member (optional)')
          .setMaxLength(2000)
          .setRequired(false),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('honeypot')
      .setDescription('Set the honeypot decoy channel')
      .addChannelOption((opt) =>
        opt
          .setName('channel')
          .setDescription('Decoy channel — anyone who posts here gets banned')
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true),
      )
      .addStringOption((opt) =>
        opt
          .setName('message')
          .setDescription('Custom bait embed text (optional) — reduces fingerprintability')
          .setMaxLength(1024)
          .setRequired(false),
      ),
  )
  .addSubcommand((sub) => sub.setName('view').setDescription('View the current configuration'))
  .addSubcommandGroup((group) =>
    group
      .setName('admins')
      .setDescription('Manage which roles (beyond Manage Server) can configure PikaSecure')
      .addSubcommand((sub) =>
        sub
          .setName('add')
          .setDescription('Grant a role permission to run /setup (Manage Server required)')
          .addRoleOption((opt) =>
            opt.setName('role').setDescription('Role to grant').setRequired(true),
          ),
      )
      .addSubcommand((sub) =>
        sub
          .setName('remove')
          .setDescription("Revoke a role's permission to run /setup (Manage Server required)")
          .addRoleOption((opt) =>
            opt.setName('role').setDescription('Role to revoke').setRequired(true),
          ),
      )
      .addSubcommand((sub) =>
        sub.setName('list').setDescription('List roles allowed to run /setup'),
      ),
  )
  .addSubcommandGroup((group) =>
    group
      .setName('review')
      .setDescription('View flagged members and audit history')
      .addSubcommand((sub) =>
        sub
          .setName('flagged')
          .setDescription('List members currently flagged for manual review')
          .addIntegerOption((opt) =>
            opt
              .setName('limit')
              .setDescription('Max results to show (default 20)')
              .setMinValue(1)
              .setMaxValue(25),
          ),
      )
      .addSubcommand((sub) =>
        sub
          .setName('log')
          .setDescription('View recent audit log entries')
          .addStringOption((opt) =>
            opt
              .setName('event_type')
              .setDescription('Filter to a specific event type')
              .addChoices(
                { name: 'joined', value: 'joined' },
                { name: 'rejoin_while_flagged', value: 'rejoin_while_flagged' },
                { name: 'verified', value: 'verified' },
                { name: 'captcha_escalated', value: 'captcha_escalated' },
                { name: 'captcha_failed', value: 'captcha_failed' },
                { name: 'captcha_max_failed', value: 'captcha_max_failed' },
                { name: 'captcha_fast_solve_flagged', value: 'captcha_fast_solve_flagged' },
                { name: 'auto_kicked', value: 'auto_kicked' },
                { name: 'honeypot_triggered', value: 'honeypot_triggered' },
                { name: 'raid_lockdown_engaged', value: 'raid_lockdown_engaged' },
                { name: 'raid_lockdown_lifted', value: 'raid_lockdown_lifted' },
                { name: 'setup_changed', value: 'setup_changed' },
              ),
          )
          .addUserOption((opt) => opt.setName('user').setDescription('Filter to a specific member'))
          .addIntegerOption((opt) =>
            opt
              .setName('limit')
              .setDescription('Max results to show (default 20)')
              .setMinValue(1)
              .setMaxValue(25),
          ),
      ),
  );

const MAX_ADMIN_ROLES = 10;

function configEmbed(config, guildVerificationLevel) {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('PikaSecure configuration')
    .addFields(
      {
        name: 'Unverified role',
        value: config.unverified_role_id ? `<@&${config.unverified_role_id}>` : 'Not set',
        inline: true,
      },
      {
        name: 'Verified role',
        value: config.verified_role_id
          ? `<@&${config.verified_role_id}>`
          : 'None (just removes unverified)',
        inline: true,
      },
      {
        name: 'Verification channel',
        value: config.verification_channel_id ? `<#${config.verification_channel_id}>` : 'Not set',
        inline: true,
      },
      {
        name: 'Mod-log channel',
        value: config.mod_log_channel_id ? `<#${config.mod_log_channel_id}>` : 'Not set',
        inline: true,
      },
      {
        name: 'Welcome channel',
        value: config.welcome_channel_id ? `<#${config.welcome_channel_id}>` : 'Not set',
        inline: true,
      },
      {
        name: 'Welcome message',
        // Discord's embed field value hard-caps at 1024 chars — tighter than the option's own
        // 2000-char (message-content) max, so this can't rely solely on the option-level cap.
        value: (config.welcome_message || DEFAULT_WELCOME_MESSAGE).slice(0, 1024),
        inline: false,
      },
      {
        name: 'Honeypot channel',
        value: config.honeypot_channel_id ? `<#${config.honeypot_channel_id}>` : 'Not set',
        inline: true,
      },
      {
        name: 'Honeypot bait message',
        value: (config.honeypot_bait_message || DEFAULT_HONEYPOT_BAIT_MESSAGE).slice(0, 1024),
        inline: false,
      },
      { name: 'Auto-kick timeout', value: `${config.verification_timeout_min} min`, inline: true },
      { name: 'Min account age', value: `${config.min_account_age_days} days`, inline: true },
      {
        name: 'Join burst threshold',
        value: `${config.join_burst_count_threshold} joins / ${config.join_burst_window_seconds}s`,
        inline: true,
      },
      {
        name: 'Captcha risk threshold',
        value: `${config.captcha_risk_threshold}/100`,
        inline: true,
      },
      { name: 'Max captcha attempts', value: `${config.max_captcha_attempts}`, inline: true },
      {
        name: 'Hard captcha threshold',
        value: `${config.hard_captcha_risk_threshold}/100`,
        inline: true,
      },
      {
        name: 'Avatar reuse threshold',
        value: `${config.avatar_reuse_count_threshold} joins / ${config.avatar_reuse_window_seconds}s`,
        inline: true,
      },
      {
        name: 'Perceptual avatar match threshold',
        value: `${config.avatar_reuse_count_threshold} joins / ${config.avatar_reuse_window_seconds}s (max ${config.perceptual_avatar_hamming_threshold}-bit difference)`,
        inline: true,
      },
      {
        name: 'Username similarity threshold',
        value: `${config.username_similarity_count_threshold} joins / ${config.username_similarity_window_seconds}s (max edit distance ${config.username_similarity_distance_threshold})`,
        inline: true,
      },
      {
        name: 'Fast-solve threshold',
        value: `${config.fast_solve_count_threshold} solves / ${config.fast_solve_window_seconds}s`,
        inline: true,
      },
      { name: 'Captcha type', value: config.captcha_type, inline: true },
      {
        name: 'Raid lockdown',
        value: config.raid_lockdown_join_count_threshold
          ? `${config.raid_lockdown_join_count_threshold} joins / burst window, holds ${config.raid_lockdown_duration_minutes} min`
          : 'Disabled (unset)',
        inline: true,
      },
      {
        name: 'Bot admin roles',
        value: config.admin_role_ids.length
          ? config.admin_role_ids.map((id) => `<@&${id}>`).join(', ')
          : 'None (Manage Server only)',
        inline: false,
      },
    );

  if (
    guildVerificationLevel !== undefined &&
    guildVerificationLevel <= GuildVerificationLevel.Low
  ) {
    embed.addFields({
      name: "⚠️ Server's own Verification Level is low",
      value:
        "This server's built-in Discord Verification Level is None or Low, which requires little more than a Discord account to join. Raising it (Server Settings → Safety Setup) is a free, native layer of defense that works alongside PikaSecure's own gate.",
      inline: false,
    });
  }

  if (config.captcha_type === 'math' || config.captcha_type === 'random') {
    embed.addFields({
      name: '⚠️ Captcha type reduces bot-resistance',
      value:
        "Math questions are trivially machine-solvable, so with captcha type set to `math` or `random`, normal-risk joins (accounts that don't otherwise trip a raid signal) can get a captcha with essentially no bot-resistance. `image` is the strongest default; only use `math`/`random` if accessibility is a higher priority for your server than raid-resistance.",
      inline: false,
    });
  }

  if (config.raid_lockdown_active) {
    embed.addFields({
      name: '🚨 Raid lockdown currently active',
      value: config.raid_lockdown_expires_at
        ? `Engaged — auto-reverts <t:${Math.floor(config.raid_lockdown_expires_at / 1000)}:R>.`
        : 'Engaged.',
      inline: false,
    });
  }

  return embed;
}

function permissionWarning(failures) {
  if (!failures.length) return undefined;
  return `⚠️ Couldn't update permissions on: ${failures.join('; ')}. Check the bot's Manage Roles permission and role position.`;
}

async function execute(interaction) {
  const guildId = interaction.guild.id;
  const config = getGuildConfig(guildId);
  const embedFor = (cfg) => configEmbed(cfg, interaction.guild.verificationLevel);

  if (!canManageBot(interaction.member, config)) {
    return interaction.reply({
      content:
        'You need the Manage Server permission or a designated PikaSecure admin role to use this.',
      flags: MessageFlags.Ephemeral,
    });
  }

  const subGroup = interaction.options.getSubcommandGroup(false);
  const sub = interaction.options.getSubcommand();

  if (subGroup === 'admins') {
    if (sub === 'list') {
      return interaction.reply({ embeds: [embedFor(config)], flags: MessageFlags.Ephemeral });
    }

    if (!isTrueAdmin(interaction.member)) {
      return interaction.reply({
        content: 'Only members with the Manage Server permission can change the admin role list.',
        flags: MessageFlags.Ephemeral,
      });
    }

    const role = interaction.options.getRole('role');

    if (sub === 'add') {
      if (config.admin_role_ids.includes(role.id)) {
        return interaction.reply({ embeds: [embedFor(config)], flags: MessageFlags.Ephemeral });
      }
      if (config.admin_role_ids.length >= MAX_ADMIN_ROLES) {
        return interaction.reply({
          content: `You can designate at most ${MAX_ADMIN_ROLES} admin roles.`,
          flags: MessageFlags.Ephemeral,
        });
      }
      const updated = updateGuildConfig(guildId, {
        admin_role_ids: [...config.admin_role_ids, role.id],
      });
      insertAuditLog(guildId, interaction.user.id, 'setup_changed', { admin_roles_added: role.id });
      return interaction.reply({ embeds: [embedFor(updated)], flags: MessageFlags.Ephemeral });
    }

    if (sub === 'remove') {
      if (!config.admin_role_ids.includes(role.id)) {
        return interaction.reply({ embeds: [embedFor(config)], flags: MessageFlags.Ephemeral });
      }
      const updated = updateGuildConfig(guildId, {
        admin_role_ids: config.admin_role_ids.filter((id) => id !== role.id),
      });
      insertAuditLog(guildId, interaction.user.id, 'setup_changed', {
        admin_roles_removed: role.id,
      });
      return interaction.reply({ embeds: [embedFor(updated)], flags: MessageFlags.Ephemeral });
    }
  }

  if (subGroup === 'review') {
    if (sub === 'flagged') {
      const records = findFlagged(guildId, interaction.options.getInteger('limit') ?? 20);
      return interaction.reply({
        embeds: [flaggedListEmbed(records)],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (sub === 'log') {
      const entries = queryAuditLog(guildId, {
        eventType: interaction.options.getString('event_type') ?? undefined,
        userId: interaction.options.getUser('user')?.id,
        limit: interaction.options.getInteger('limit') ?? 20,
      });
      return interaction.reply({
        embeds: [auditLogListEmbed(entries)],
        flags: MessageFlags.Ephemeral,
      });
    }
  }

  if (sub === 'roles') {
    const unverified = interaction.options.getRole('unverified');
    const verified = interaction.options.getRole('verified');
    const updated = updateGuildConfig(guildId, {
      unverified_role_id: unverified.id,
      verified_role_id: verified ? verified.id : undefined,
    });
    insertAuditLog(guildId, interaction.user.id, 'setup_changed', {
      roles: { unverified: unverified.id, verified: verified?.id },
    });

    const channelFailures = await syncChannelPermissions(interaction.guild, updated);
    const honeypotFailures = await syncHoneypotPermissions(interaction.guild, updated);
    return interaction.reply({
      content: permissionWarning([...channelFailures, ...honeypotFailures]),
      embeds: [embedFor(updated)],
      flags: MessageFlags.Ephemeral,
    });
  }

  if (sub === 'channels') {
    const verification = interaction.options.getChannel('verification');
    const modLogChannel = interaction.options.getChannel('modlog');

    if (verification.id === modLogChannel.id) {
      return interaction.reply({
        content:
          'Verification and mod-log channels must be different — using the same channel for both would leave unverified members unable to see the verify gate.',
        flags: MessageFlags.Ephemeral,
      });
    }

    const channelChanged = config.verification_channel_id !== verification.id;
    const updated = updateGuildConfig(guildId, {
      verification_channel_id: verification.id,
      mod_log_channel_id: modLogChannel.id,
    });
    insertAuditLog(guildId, interaction.user.id, 'setup_changed', {
      channels: { verification: verification.id, modlog: modLogChannel.id },
    });

    const failures = await syncChannelPermissions(interaction.guild, updated);
    if (channelChanged && config.verification_channel_id) {
      failures.push(
        ...(await revokeVerificationChannelPermissions(
          interaction.guild,
          config.verification_channel_id,
          updated.unverified_role_id,
        )),
      );
    }

    const edited = !channelChanged && (await refreshGateMessage(interaction.guild, updated));
    if (!edited) {
      if (channelChanged && config.verification_channel_id && config.gate_message_id) {
        try {
          const oldChannel = await interaction.guild.channels.fetch(config.verification_channel_id);
          const oldMessage = await oldChannel.messages.fetch(config.gate_message_id);
          await oldMessage.delete();
        } catch (err) {
          logger.warn(`Failed to delete stale gate message in guild ${guildId}:`, err.message);
        }
      }
      try {
        const message = await verification.send(buildGateMessagePayload(updated));
        updateGuildConfig(guildId, { gate_message_id: message.id });
      } catch (err) {
        logger.error(`Failed to post gate message in guild ${guildId}:`, err.message);
      }
    }

    return interaction.reply({
      content: permissionWarning(failures),
      embeds: [embedFor(getGuildConfig(guildId))],
      flags: MessageFlags.Ephemeral,
    });
  }

  if (sub === 'welcome') {
    const channel = interaction.options.getChannel('channel');
    const message = interaction.options.getString('message');
    const updated = updateGuildConfig(guildId, {
      welcome_channel_id: channel.id,
      welcome_message: message ?? undefined,
    });
    insertAuditLog(guildId, interaction.user.id, 'setup_changed', {
      welcome: { channel: channel.id, message: message ?? undefined },
    });

    let emojiWarning;
    if (message) {
      await ensureAppEmojis(interaction.client);
      const { unresolved } = resolveEmojis(message, interaction.client, interaction.guild);
      if (unresolved.length) {
        emojiWarning = `⚠️ Couldn't find emoji ${unresolved.map((n) => `:${n}:`).join(', ')} — the bot can only use emojis from this server, servers it's in, or emojis uploaded to the bot in the Developer Portal. They'll show as plain text until one of those is available.`;
      }
    }

    return interaction.reply({
      content: emojiWarning,
      embeds: [embedFor(updated)],
      flags: MessageFlags.Ephemeral,
    });
  }

  if (sub === 'honeypot') {
    const channel = interaction.options.getChannel('channel');
    const baitMessage = interaction.options.getString('message');
    const previousHoneypotChannelId = config.honeypot_channel_id;
    const updated = updateGuildConfig(guildId, {
      honeypot_channel_id: channel.id,
      honeypot_bait_message: baitMessage ?? undefined,
    });
    insertAuditLog(guildId, interaction.user.id, 'setup_changed', {
      honeypot: { channel: channel.id, message: baitMessage ?? undefined },
    });

    const failures = await syncHoneypotPermissions(interaction.guild, updated);
    if (previousHoneypotChannelId && previousHoneypotChannelId !== channel.id) {
      failures.push(
        ...(await revokeHoneypotPermissions(
          interaction.guild,
          previousHoneypotChannelId,
          updated.unverified_role_id,
        )),
      );
    }

    try {
      const baitEmbedMessage = await channel.send(buildHoneypotBaitPayload(updated));
      await baitEmbedMessage.react(HONEYPOT_BAIT_EMOJI);
      updateGuildConfig(guildId, { honeypot_message_id: baitEmbedMessage.id });
    } catch (err) {
      logger.error(`Failed to post honeypot bait message in guild ${guildId}:`, err.message);
    }

    await refreshGateMessage(interaction.guild, updated);

    return interaction.reply({
      content: permissionWarning(failures),
      embeds: [embedFor(getGuildConfig(guildId))],
      flags: MessageFlags.Ephemeral,
    });
  }

  if (sub === 'thresholds') {
    // getInteger returns null for both "omitted" and an explicit 0 — ?? can't tell those apart,
    // but they mean different things here: omitted must leave the stored threshold unchanged
    // (undefined, filtered out by updateGuildConfig), while an explicit 0 is the documented
    // "disable raid lockdown" sentinel and must become a real null so it's actually stored.
    const rawRaidLockdownJoinCount = interaction.options.getInteger('raid_lockdown_join_count');
    const raidLockdownJoinCountThreshold =
      rawRaidLockdownJoinCount === null
        ? undefined
        : rawRaidLockdownJoinCount === 0
          ? null
          : rawRaidLockdownJoinCount;

    const fields = {
      verification_timeout_min: interaction.options.getInteger('timeout_minutes') ?? undefined,
      min_account_age_days: interaction.options.getInteger('min_account_age_days') ?? undefined,
      join_burst_count_threshold: interaction.options.getInteger('join_burst_count') ?? undefined,
      join_burst_window_seconds:
        interaction.options.getInteger('join_burst_window_seconds') ?? undefined,
      captcha_risk_threshold: interaction.options.getInteger('captcha_risk_threshold') ?? undefined,
      max_captcha_attempts: interaction.options.getInteger('max_captcha_attempts') ?? undefined,
      hard_captcha_risk_threshold:
        interaction.options.getInteger('hard_captcha_risk_threshold') ?? undefined,
      avatar_reuse_count_threshold:
        interaction.options.getInteger('avatar_reuse_count_threshold') ?? undefined,
      avatar_reuse_window_seconds:
        interaction.options.getInteger('avatar_reuse_window_seconds') ?? undefined,
      perceptual_avatar_hamming_threshold:
        interaction.options.getInteger('avatar_hamming_threshold') ?? undefined,
      username_similarity_count_threshold:
        interaction.options.getInteger('username_similarity_count') ?? undefined,
      username_similarity_window_seconds:
        interaction.options.getInteger('username_similarity_window') ?? undefined,
      username_similarity_distance_threshold:
        interaction.options.getInteger('username_similarity_distance') ?? undefined,
      fast_solve_count_threshold: interaction.options.getInteger('fast_solve_count') ?? undefined,
      fast_solve_window_seconds:
        interaction.options.getInteger('fast_solve_window_seconds') ?? undefined,
      captcha_type: interaction.options.getString('captcha_type') ?? undefined,
      raid_lockdown_join_count_threshold: raidLockdownJoinCountThreshold,
      raid_lockdown_duration_minutes:
        interaction.options.getInteger('raid_lockdown_duration_minutes') ?? undefined,
    };
    const updated = updateGuildConfig(guildId, fields);
    const changed = Object.fromEntries(
      Object.entries(fields).filter(([, value]) => value !== undefined),
    );
    insertAuditLog(guildId, interaction.user.id, 'setup_changed', { thresholds: changed });
    return interaction.reply({ embeds: [embedFor(updated)], flags: MessageFlags.Ephemeral });
  }

  if (sub === 'view') {
    return interaction.reply({
      embeds: [embedFor(getGuildConfig(guildId))],
      flags: MessageFlags.Ephemeral,
    });
  }
}

module.exports = { data, execute };
