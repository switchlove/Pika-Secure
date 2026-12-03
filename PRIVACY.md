# PikaSecure Privacy Policy

**Effective date:** December 1, 2026

This Privacy Policy explains what information the PikaSecure Discord bot ("PikaSecure", "the bot", "we", "us")
collects, why, how long it is kept, and how to have it deleted. It is written to match what the bot's code actually
does — the source code is public at [github.com/switchlove/Pika-Secure](https://github.com/switchlove/Pika-Secure).

## Scope

This policy covers the **hosted PikaSecure bot** operated by the PikaSecure maintainers. PikaSecure is open-source
software, so anyone can run their own copy. Self-hosted copies are operated by whoever runs them, and this policy does
not apply to them — contact that bot's operator instead.

## Information we collect

PikaSecure only acts in servers that have added it. It only works with information Discord gives it through its
API. Everything it stores is kept in a database on the bot's own server.

| Data                    | What it contains                                                                                                                                                                                                                                                                                                         | Why                                                                                                                                                                       | How long it's kept                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| **Server settings**     | Server ID; the role, channel and message IDs chosen during `/setup`; admin role IDs; the welcome message text; threshold settings; whether a raid lockdown is active                                                                                                                                                     | To run the bot the way each server set it up                                                                                                                              | Until the bot is removed from the server                                                           |
| **Verification records** | Server ID, user ID, verification status (pending, captcha, verified, kicked or flagged), risk score and the reasons for it (for example "new account" or "no avatar"), the current captcha answer and type, number of failed captcha attempts, join time and verification deadline | To screen new members, check captcha answers, kick members who don't verify in time, and stop flagged members from getting a clean slate by leaving and rejoining | Until the bot is removed from the server                                                           |
| **Audit log**           | Server ID, user ID, event type (for example joined, verified, escalated to captcha, auto-kicked, honeypot triggered, raid lockdown, or a settings change made with `/setup`) and event details such as the risk score and reasons                                                                                                                                                      | So server moderators can review what the bot did and why, using `/setup review`                                                                                                                  | 90 days, then deleted automatically                                                                |
| **Raid signals**        | Server ID, join times, avatar fingerprints (a short hash, not the image), usernames converted to a simplified form for comparison, and captcha solve times. No user IDs are stored with these.                                                                                                                                       | To spot raids: bursts of joins, many accounts reusing the same or similar avatar, groups of similar usernames, and captchas solved suspiciously fast                     | 24 hours, then deleted automatically                                                               |

To work out a risk score, the bot also reads some of a joining member's public Discord profile at the moment they
join. This includes account creation date, username and avatar. Avatar images are downloaded from Discord only to
compute the fingerprint above. **The images themselves are never saved.**

## What we don't collect

- **Message content.** PikaSecure does not request Discord's Message Content intent and never reads or stores what
  people write. The only message it acts on is a post in a server's honeypot channel, where posting at all triggers a
  ban. The text of that post is not read or stored.
- Direct messages, voice data, IP addresses, email addresses, payment information, or any data from servers the bot
  isn't in.
- No analytics, tracking or advertising tools are used.

## How information is used

Information is used only to provide the bot's features: quarantining and verifying new members, issuing captchas,
detecting raids, temporary raid lockdowns, honeypot bans, welcome messages, and logging these actions for the
server's moderators. It is never used for advertising, profiling outside the server, or AI/model training.

## How information is shared

- **With the server's moderators.** PikaSecure posts reports about joins, captchas, kicks and bans to the server's own
  mod-log channel. Admins can also view flagged members and the audit log with `/setup review`. Messages posted to a
  server's channels are controlled by that server and by Discord, not by us, and deleting the bot's database
  records does not remove them.
- **With Discord.** The bot uses Discord's API to do its job (for example to assign roles, kick or ban members, and
  post messages). Discord's handling of data is covered by
  [Discord's Privacy Policy](https://discord.com/privacy).
- **Nobody else.** We do not sell, rent or trade any information. We will only share it if required by law.

## Storage and security

Data is stored in a database on the server that runs the bot and is only accessible to the bot's operators. We take
reasonable steps to protect it, but no system is perfectly secure.

## Deletion and your choices

- **Automatic deletion:** raid signals are deleted after 24 hours and audit log entries after 90 days.
- **Removing the bot:** when PikaSecure is removed from a server, **all** data for that server is deleted right away.
  This includes server settings, verification records, audit log entries and raid signals.
- **Requests:** to ask what data is held about you, or to have it corrected or deleted, email
  **contact@pikasecure.app** with your Discord user ID (and the server ID, if you know it). Server owners can make the
  same request for their whole server. We will respond within 30 days. Please note that deleting a verification
  record that has been flagged may let someone get past a server's protections, so server moderators may be told
  about the request.

Depending on where you live, you may have extra rights under local privacy law (for example the GDPR or CCPA), such
as the right to access, correct, delete or object to the processing of your data. Use the email address above to
exercise them. Where the GDPR applies, we process this data based on the legitimate interest of server owners in
protecting their communities from spam, raids and abuse.

## Children

PikaSecure is intended for use on Discord, which requires users to be at least 13 years old (or older where local law
requires). We do not knowingly collect information from anyone below Discord's minimum age.

## Changes to this policy

We may update this policy as the bot changes. The latest version is always available in this repository, and the
change history is visible in its Git log. Significant changes will be noted by updating the effective date above.

## Contact

Questions about this policy? Email **contact@pikasecure.app**.

See also the [Terms of Service](TERMS.md).
