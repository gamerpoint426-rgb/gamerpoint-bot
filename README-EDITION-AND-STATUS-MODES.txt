GamerPointMC Bot Panel — Edition and Player Status Auto

Bot connection
- Each bot connects directly to the host and port configured in its Settings.
- Target-server switching has been removed. The bot stays on the configured server.
- Direct/Proxy connection mode selection has been removed.
- Java Edition uses the existing Mineflayer runner (bot.js).
- Bedrock Edition uses bedrock-bot.js and bedrock-protocol.
- Default ports: Java 25565; Bedrock 19132.

Player Status Auto
- Default status check interval: 5 seconds.
- The interval can be changed per bot in Settings (1–300 seconds).
- A server is considered online if the status service reports online OR its player capacity is greater than zero. Therefore 0 / 100 is ONLINE.
- A server is considered offline only when the status response is offline and Players is 0 / 0. Player Status Auto then starts the bot if it is stopped.
- When the server is online, Player Status Auto stops the bot process and its reconnect loop.
- If the status lookup fails or returns an unclear response, the monitor takes no automatic action.
- Changing the interval while monitoring is active applies the new interval immediately.

Login Off
- Stops the bot and disables Player Status Auto for that bot.

Deployment
- Install dependencies with npm install.
- Use Node.js 22 or newer.
