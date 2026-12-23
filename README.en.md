<p align="center">
  <img src="grafika/baner.svg" width="100%" alt="AntyNuke by AquaCode. Three channel lists: before the attack, after the deletions and after the restore.">
</p>

<p align="center"><a href="README.md">Polski</a> · <b>English</b></p>

# AntyNuke

[![tests](https://github.com/io600/Bot-pod-AntyNuke/actions/workflows/ci.yml/badge.svg)](https://github.com/io600/Bot-pod-AntyNuke/actions/workflows/ci.yml)

A Discord bot that protects your server from being nuked. When someone starts mass deleting channels and roles or banning people, the bot kicks them out, cleans up after them and restores what disappeared.

It is the same bot in two versions: **[JavaScript](js)** and **[Rust](rust)**. They do the same things and share the same settings, so you run just one of them.

[Getting started](#getting-started) · [What it watches](#what-it-watches) · [Settings](#settings) · [Which version to pick](#which-version-to-pick) · [What it will not do](#what-it-will-not-do) · [Common problems](#common-problems)

## What it does

1. **Catches the attacker.** It reads the server's audit log live and counts what each person does. Whoever reaches a limit is punished right away, even if they have Administrator.
2. **Cleans up after them.** It deletes their webhooks, channels and roles, bans the bots they added, lifts their bans and timeouts and takes back the permissions they granted.
3. **Restores the server.** It brings back deleted channels with their category, permissions and order. It brings back roles and returns them to the people who had them.
4. **Sends a report.** To the log channel and to the owner's DMs. The report also lists anything that could not be repaired.

<p align="center">
  <img src="grafika/raport.en.png" width="600" alt="Report preview: attack stopped, the attacker, the reason, the punishment and the list of removed, restored and undone things."><br>
  <sub>Preview with sample data.</sub>
</p>

## Getting started

### 1. Create the bot on Discord

1. In the [Discord portal](https://discord.com/developers/applications) click **New Application** and give it a name. Use a separate application, because the bot sets its own command list and would wipe the commands of another bot.
2. In the **Bot** tab turn on **Server Members Intent** and save the changes.
3. In the same tab click **Reset Token** and copy the token. It works like a password, so do not show it to anyone.
4. Invite the bot with this link. Replace `APPLICATION_ID` with the number from the **General Information** tab:

   ```
   https://discord.com/oauth2/authorize?client_id=APPLICATION_ID&scope=bot&permissions=8
   ```

5. In the server settings drag the bot's role to the very top of the role list. Discord only lets a bot kick and ban people whose role is lower than its own.

`permissions=8` is Administrator. The bot needs it to see every channel and to restore roles. It can only grant permissions it has itself.

### 2. Download it and add the token

```bash
git clone https://github.com/io600/Bot-pod-AntyNuke
cd Bot-pod-AntyNuke
cp .env.example .env
```

Open the `.env` file, paste the token right after `TOKEN=` and change `JEZYK=pl` to `JEZYK=en`, so the bot speaks English.

No Git? On the repo page click **Code**, then **Download ZIP**, unpack it and rename `.env.example` to `.env`.

### 3. Run one of the versions

**JavaScript.** You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm start
```

**Rust.** You need [Rust](https://rustup.rs) 1.89 or newer and a C compiler. On Windows the Rust installer offers to install one for you, on Ubuntu and Debian it is the `build-essential` package. The first build takes a few minutes.

```bash
cd rust
cargo run --release
```

The finished program is `rust/target/release/antynuke` (`antynuke.exe` on Windows). You can move it somewhere else, as long as the `.env` file goes with it.

When the bot is ready, the console shows:

```
Logged in as AntyNuke.
My server: protection ready, channels 42, roles 17.
```

The bot has to run all the time. While it is off, it stops nobody.

### 4. Set it up on your server

> [!WARNING]
> Protection is on from the start. An admin who is not exempt gets kicked for adding a bot or for deleting three channels.

Type `/antynuke`. Only the server owner can open the panel. Pick a log channel, add the people and bots you trust to the exempt list, then look at the **Readiness** section.

Try the bot on a test server first: give a second account Administrator and delete three channels with it.

## What it watches

| Action | When it punishes | What the bot does afterwards |
|---|---|---|
| Deleting channels | 3 times in 10 min | restores them |
| Creating channels | 3 times in 10 min | deletes them |
| Deleting roles | 3 times in 10 min | restores them and gives them back to people |
| Creating roles | 3 times in 10 min | deletes them |
| Bans | 3 times in 10 min | lifts them |
| Kicks | 3 times in 10 min | reports how many people were kicked |
| Pruning members | right away | reports how many people were kicked |
| Timeouts | 3 times in 10 min | lifts them |
| Adding a bot | right away | bans the added bot |
| Creating webhooks | 3 times in 10 min | deletes them |
| Granting dangerous permissions | 3 times in 10 min | takes them back |
| Changing the vanity URL | right away | reports the previous address |

These are the default limits, and the default punishment is a kick. You can change both in the panel.

Dangerous permissions are Administrator, managing the server, roles, channels and webhooks, and kicking and banning members.

## Settings

<img src="grafika/panel.en.png" align="right" width="350" alt="Preview of the /antynuke panel: protection status, watched actions, readiness and menus for changing the settings.">

Everything is set in the `/antynuke` panel.

**Limit and punishment.** For each action you choose how many times (1 to 50), in how many minutes (1 to 60) and what the punishment is:

- kick,
- ban,
- remove roles,
- log only, which means just a report,
- do not watch.

**Log channel.** Without it, reports only go to the owner's DMs.

**Exempt people and roles.** Up to 25 people and 25 roles. Add the admins you trust, moderators who ban a lot, and ticket bots.

**Turn protection off.** Do this before you rebuild the server. After you turn it back on, only new actions count.

**Readiness.** The bot checks whether it has Administrator, whether its role is high enough and whether the server's 2FA requirement blocks it.

<br clear="both">

### The `.env` file

| Name | What it sets | Default |
|---|---|---|
| `TOKEN` | the bot token | |
| `JEZYK` | language of the panel, reports and console: `pl` or `en` | `pl` |
| `PODPIS` | the line at the bottom of the panel and reports, an empty `PODPIS=` removes it | by AquaCode |
| `DANE` | folder for the settings and the server copy | `dane` |

The `dane` folder is created next to the `.env` file. It holds the settings and a copy of the server layout, so keep it when you update. Both versions store it the same way: you can switch between JavaScript and Rust without setting anything up again.

## Which version to pick

| | JavaScript | Rust |
|---|---|---|
| Bot hosting | yes, the start file is `js/src/index.js` | only if it lets you run your own program |
| VPS or your own computer | yes | yes |
| Memory | about 80 MB | about 15 MB |
| What the server needs | Node.js and the whole repo | just the `antynuke` file and `.env` |
| Updating | `git pull`, `npm install`, restart | `git pull`, `cargo build --release`, restart |

Memory was measured shortly after the start on a simulated server: 5000 people with roles, 100 roles and 200 channels.

Not sure which one to take? Take JavaScript.

## Good to know

- The bot undoes everything from the table that the attacker did in the last 15 minutes, not only the action they were punished for.
- Someone who was punished and comes back has no margin for 10 minutes. One such action is enough to get them kicked again.
- An exempt role can only be granted by the owner or by someone who is exempt. Anyone else is punished for it right away.
- For other bots only destructive actions count: deleting channels and roles they did not create, pruning members and granting dangerous permissions. A ticket bot can delete the tickets it opened.
- Removing roles turns into a kick when it would not help, for example with a bot.
- Giving roles back to hundreds of people takes a while, because Discord limits how fast bots can work.
- After a restart the bot checks the last 15 minutes of the audit log and finishes an interrupted repair.
- One bot can protect many servers, each with its own settings. From 100 servers on, Discord requires the bot to be verified.

## What it will not do

**It will not stop:**

- a stolen owner account or anyone who is exempt,
- a person whose role is higher than the bot's role (the report will say so),
- another bot that only bans, kicks or creates channels,
- a raid, meaning a wave of new accounts or chat spam.

**It will not bring back:**

- messages, threads, emojis, stickers, role icons and server settings,
- names, order and permissions that someone only changed and did not delete,
- kicked people (they have to rejoin on their own) and the vanity URL (you set it by hand),
- damage older than 15 minutes if the bot was off at the time.

## Common problems

| What you see | What to do |
|---|---|
| “Turn on SERVER MEMBERS INTENT” | Turn on that switch in the **Bot** tab and start the bot again. |
| “Discord rejected the token” | Click **Reset Token** and paste the new token into `.env`. |
| “No token” | The file has to be named `.env`, not `.env.txt` or `.env.example`, and sit in the bot's folder. |
| No `/antynuke` command | Only administrators can see it. Refresh Discord (Ctrl+R) and check that the bot is running. |
| “The bot's role is too low” | Drag its role to the very top and click **Check again**. |
| “This server requires 2FA” | Turn on 2FA on the Discord account that owns the application and start the bot again. |
| The bot kicked someone you trust | Add them to the exempt list, invite them back and return their roles. |
| “Discord will allow this again in … min” | Discord blocked that action for longer. Finish it by hand. |

## For developers

```
js/        JavaScript version, built on @discordjs/ws and @discordjs/rest
rust/      Rust version, built on twilight and hyper
wspolne/   texts, default settings and test cases shared by both versions
proba/     a fake Discord and attack scenarios
```

| Command | What it checks |
|---|---|
| `npm test` | the logic of the JavaScript version |
| `cargo test` in the `rust` folder | the logic of the Rust version on the same cases |
| `npm run proba` | runs attacks against both versions and compares that they did the same |

`npm run proba` works on Linux. It also checks Rust if you build it first (`cargo build --release`).

You can change the bot's texts in `wspolne/pl.json` and `wspolne/en.json`. Rust has to be rebuilt afterwards.

## License

[MIT](LICENSE). You can use the bot, modify it and share it.

by [AquaCode](https://discord.gg/aquacode)
