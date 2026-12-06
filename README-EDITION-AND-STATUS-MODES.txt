GamerPointMC Bot Panel — Edition and Player Status Modes

Per-bot edition
- Open Settings on a bot and choose Java Edition or Bedrock Edition.
- Java uses the existing Mineflayer runner (bot.js) and keeps the existing behavior.
- Bedrock uses bedrock-bot.js and bedrock-protocol.
- Default ports: Java 25565; Bedrock 19132. The panel switches between these defaults when the edition changes; custom ports remain editable.

Separate control modes
- Old Method: use the existing start/stop switch. This preserves the original bot connect/reconnect behavior.
- Player Status Auto: enable the dedicated button to check the configured server every 30 seconds. When the status service reports offline and Players is exactly 0 / 0, the panel starts the bot. When the server is online, it stops the bot process, which also ends its reconnect loop.
- If the status lookup fails or returns an unclear state, the monitor does not start or stop the bot.
- Login Off: stops the bot and disables Player Status Auto for that bot.

Status lookup
- Uses the public mcstatus.io Java/Bedrock status endpoint. The panel host must be able to make outbound HTTPS requests.
- Player Status Auto checks the selected edition and configured host/port. In Proxy mode it checks the proxy host.

Deployment
- Install dependencies with npm install so bedrock-protocol is installed.
- Keep Node.js 22 or newer.
