# GamerPointMC Bot Panel

Node.js control panel for Java (Mineflayer) and Bedrock (bedrock-protocol) Minecraft bots.

## Run locally / Android Termux

Install Node.js 22 or newer and Git. In Termux:

```sh
pkg update && pkg upgrade
pkg install nodejs-lts git
git clone https://github.com/gamerpoint426-rgb/gamerpoint-bot.git
cd gamerpoint-bot
npm install
export PANEL_PASSWORD='choose-a-strong-panel-password'
export BOT_COUNT=8
npm start
```

Open `http://127.0.0.1:3000` in your phone browser. Keep the Termux session running while you want the panel and bots online.

## Railway

Deploy this repository as a Node.js service. Railway can use the `npm start` start command and supplies the `PORT` environment variable automatically.

Set these variables in Railway:

- `PANEL_PASSWORD`: a strong password for the web panel (do not keep the default).
- `BOT_COUNT`: number of bot slots to create (default `8`, maximum `100`).
- `DATA_DIR`: optional persistent-volume mount path, e.g. `/data`, so saved bot settings survive redeploys.

## Bot accounts and configuration

Bot slots are generated from `BOT_COUNT`. To add more slots, change only that value. Default Minecraft usernames are `__bot1`, `__bot2`, ... and their default authentication passwords are `bot__1`, `bot__2`, ... . You can customize each bot in its Settings panel.

The Global Settings panel applies shared values to all bot slots; individual bot settings can then override them. Start Selected starts the first N bot slots selected in the count control. Stop All stops every running bot.

Login On/Off controls only automatic `/login` and `/register` messages. It does not start, stop, or disable monitoring for a bot.

## Minecraft editions

- Java Edition uses the Mineflayer client and normally uses port `25565`.
- Bedrock Edition uses bedrock-protocol and normally uses port `19132`.

Set the correct server address, edition, and port in the bot's Settings panel. If a Bedrock connection fails, inspect that bot's Console and use the exact error message to diagnose protocol, address, or server-side restrictions.
