const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const { spawn } = require("child_process");
const path = require("path");
const crypto = require("crypto");
const fs = require("fs");
const STATUS_API = "https://api.mcstatus.io/v2/status";

const PORT = Number(process.env.PORT || process.env.PANEL_PORT || 3000);
const PANEL_PASSWORD = process.env.PANEL_PASSWORD || "gamerpoint";
const ROOT = path.resolve(__dirname, "..");
const BOT_ENTRY = process.env.BOT_ENTRY || path.join(ROOT, "bot.js");
const DEFAULT_DISCONNECT = Number(process.env.DISCONNECT_INTERVAL_MS || 0);
const DEFAULT_ROUTE = Number(process.env.ROUTE_DELAY_MS || 10000);
const DEFAULT_LOGIN = Number(process.env.LOGIN_DELAY_MS || 1500);
const REQUESTED_DATA_DIR = process.env.DATA_DIR || "/data";
function ensureWritableDir(dir) {
  try { fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); return dir; }
  catch (e) { console.warn(`[STORAGE] ${dir} is not writable; using local server storage instead.`); const fallback = path.join(ROOT, ".panel-data"); fs.mkdirSync(fallback, { recursive: true }); return fallback; }
}
const DATA_DIR = ensureWritableDir(REQUESTED_DATA_DIR);
const CONFIG_FILE = process.env.CONFIG_FILE || path.join(DATA_DIR, "bot-config.json");

function loadSavedConfigs() {
  try {
    if (!fs.existsSync(CONFIG_FILE)) return {};
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
    return raw && typeof raw === "object" ? raw : {};
  } catch (e) {
    console.error(`[CONFIG] Could not load ${CONFIG_FILE}: ${e.message}`);
    return {};
  }
}
function saveConfigs() {
  try {
    fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
    const tmp = `${CONFIG_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(configs, null, 2), "utf8");
    fs.renameSync(tmp, CONFIG_FILE);
    return true;
  } catch (e) {
    console.error(`[CONFIG] Could not save ${CONFIG_FILE}: ${e.message}`);
    return false;
  }
}

const BOT_COUNT = Math.max(1, Math.min(100, Number.parseInt(process.env.BOT_COUNT || "20", 10) || 8));
const legacyDefaults = {
  "1": ["Hub", "play.gamerpointmc.qzz.io", 25565, 0],
  "2": ["Arcade", "play.gamerpointmc.qzz.io", 25565, 0],
  "3": ["Bedwars", "play.gamerpointmc.qzz.io", 25565, 0],
  "4": ["Skywars", "gamerpoint.mcsh.io", 25565, 300000],
  "5": ["Wammu", "gpmcsurvival.mcsh.io", 25565, 300000],
  "6": ["cat", "gpmcminigame.mcsh.io", 25565, 300000],
  "7": ["Wammmu", "gamerpointmc904.mcsh.io", 25565, 300000],
  "8": ["meamea", "gpmcbot8.mcsh.io", 25565, 300000]
};
const configs = {};
for (let n = 1; n <= BOT_COUNT; n++) {
  const id = String(n), legacy = legacyDefaults[id];
  configs[id] = {
    name: `__bot${id}`,
    host: process.env[`BOT${id}_HOST`] || legacy?.[1] || process.env.BOT_HOST || "play.gamerpointmc.qzz.io",
    port: Number(process.env[`BOT${id}_PORT`] || legacy?.[2] || process.env.BOT_PORT || 25565),
    edition: "java",
    password: process.env[`BOT${id}_PASSWORD`] || `bot__${id}`,
    autoAuthEnabled: true,
    disconnectInterval: DEFAULT_DISCONNECT,
    reconnectDelay: legacy?.[3] || 60000,
    routeDelay: DEFAULT_ROUTE,
    loginDelay: DEFAULT_LOGIN,
    statusCheckInterval: 5000
  };
}

const savedConfigs = loadSavedConfigs();
for (const id of Object.keys(configs)) {
  if (savedConfigs[id] && typeof savedConfigs[id] === "object") {
    const saved = { ...savedConfigs[id] };
    if (saved.autoAuthEnabled === undefined && saved.loginOff !== undefined) saved.autoAuthEnabled = !saved.loginOff;
    if (["Hub","Arcade","Bedwars","Skywars","Wammu","cat","Wammmu","meamea"].includes(saved.name)) delete saved.name;
    if (/^Notgpbot\d+$/.test(String(saved.password || ""))) delete saved.password;
    Object.assign(configs[id], saved);
  }
  configs[id].name = configs[id].name || `__bot${id}`;
  configs[id].password = configs[id].password || `bot__${id}`;
  delete configs[id].target; delete configs[id].mode; delete configs[id].proxyHost;
  delete configs[id].loginOff;
  configs[id].statusCheckInterval=5000;
}
saveConfigs();

const bots = {};
for (const id of Object.keys(configs)) bots[id] = { proc: null, log: [], actualServer: "unknown", lastStart: null, monitor: false, status: "unknown", players: "unknown", checking: false, loginOff: configs[id].autoAuthEnabled === false };
const SESSION_MAX_AGE = 30 * 24 * 60 * 60; // 30 days
// Authentication is carried by a signed cookie, so a Render restart cannot invalidate
// the panel session merely because the server cannot write /data. No plaintext password is stored.
const SESSION_SECRET = crypto.createHash("sha256").update(String(PANEL_PASSWORD) + "|gpmc-panel-session-v2").digest("hex");
function signSession(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  return `${body}.${sig}`;
}
function verifySession(token) {
  try {
    const [body, sig] = String(token || "").split(".");
    if (!body || !sig) return false;
    const expected = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return data && Number.isFinite(Number(data.iat)) && Date.now() - Number(data.iat) <= SESSION_MAX_AGE * 1000;
  } catch { return false; }
}
function isAuthed(req) {
  const cookie = req.headers.cookie || "";
  const match = cookie.match(/(?:^|;\s*)gpmc_session=([^;]+)/);
  return !!match && verifySession(match[1]);
}
function requireAuth(req, res, next) { if (!isAuthed(req)) return res.status(401).json({ ok: false, error: "Unauthorized" }); next(); }
function addLog(id, line) {
  const msg = `[${new Date().toISOString()}] ${line}`;
  bots[id].log.push(msg); if (bots[id].log.length > 1500) bots[id].log.shift();
  if (wss) wss.clients.forEach(ws => { if (ws.readyState === WebSocket.OPEN && ws.authed) ws.send(JSON.stringify({ type: "log", id, line: msg })); });
}
function detectServer(line) {
  const clean = String(line).replace(/^\[[^\]]+\]\s*/, "");
  const m = clean.match(/Server detected:\s*([a-z0-9_-]+)/i);
  return m ? m[1].toLowerCase() : null;
}
function state() {
  const out = {};
  for (const id of Object.keys(bots)) {
    const c = configs[id];
    out[id] = { running: !!bots[id].proc, name: c.name, edition: c.edition || "java", host: c.host, port: c.port, monitor: !!bots[id].monitor, loginOff: !!bots[id].loginOff, serverStatus: bots[id].status, players: bots[id].players, password: c.password, disconnectInterval: c.disconnectInterval, reconnectDelay: c.reconnectDelay, routeDelay: c.routeDelay, loginDelay: c.loginDelay, statusCheckInterval: c.statusCheckInterval || 5000 };
  }
  return out;
}
function broadcastState() {
  const msg = JSON.stringify({ type: "state", bots: state() });
  if (wss) wss.clients.forEach(ws => { if (ws.readyState === WebSocket.OPEN && ws.authed) ws.send(msg); });
}
function startBot(id) {
  const b = bots[id], c = configs[id];
  if (!b) return { ok: false, error: "Unknown bot" };
  if (b.proc) return { ok: false, error: "Bot already running" };
  const connectHost = c.host;
  const env = { ...process.env, BOT_EDITION: c.edition || "java", BOT_HOST: connectHost, BOT_PORT: String(c.port), DIRECT_CONNECT: "true", BOT_TARGET: "lobby", BOT_PASSWORD: c.password, BOT_NAME: c.name, AUTO_AUTH: b.loginOff ? "false" : "true", DISCONNECT_INTERVAL_MS: String(c.disconnectInterval), RECONNECT_DELAY_MS: String(c.reconnectDelay), ROUTE_DELAY_MS: String(c.routeDelay), LOGIN_DELAY_MS: String(c.loginDelay), MC_VERSION: process.env.MC_VERSION || "1.21.11" };
  const entry = (c.edition || "java") === "bedrock" ? path.join(ROOT, "bedrock-bot.js") : BOT_ENTRY;
  const child = spawn(process.execPath, [entry], { cwd: ROOT, env, stdio: ["pipe", "pipe", "pipe"] });
  b.proc = child; b.actualServer = "connecting"; b.lastStart = Date.now();
  addLog(id, `STARTED ${c.name} @ ${connectHost}:${c.port} (${c.edition || "java"})`);
  child.stdout.on("data", d => d.toString().split(/\r?\n/).filter(Boolean).forEach(x => { const detected = detectServer(x); if (detected) b.actualServer = detected; addLog(id, x); broadcastState(); }));
  child.stderr.on("data", d => d.toString().split(/\r?\n/).filter(Boolean).forEach(x => { if (/Chunk size is 63 but only 29 was read/i.test(x)) return; addLog(id, `[ERR] ${x}`); }));
  child.stdin.on("error", err => addLog(id, `[STDIN ERROR] ${err.message}`));
  child.on("error", err => addLog(id, `[PROCESS ERROR] ${err.message}`));
  child.on("exit", (code, signal) => { b.proc = null; b.actualServer = "disconnected"; addLog(id, `STOPPED (code=${code}, signal=${signal || "none"})`); broadcastState(); });
  broadcastState(); return { ok: true };
}
function stopBot(id) {
  const b = bots[id]; if (!b) return { ok: false, error: "Unknown bot" }; if (!b.proc) return { ok: false, error: "Bot is not running" };
  addLog(id, "STOP requested by panel"); try { b.proc.kill("SIGTERM"); } catch {} return { ok: true };
}
function updateConfig(id, body) {
  const c = configs[id]; if (!c) return { ok: false, error: "Unknown bot" };
  if (body.name !== undefined) { const name = String(body.name).trim(); if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) return { ok: false, error: "Invalid bot name (1-16 letters, numbers, underscore)" }; c.name = name; }
  if (body.edition !== undefined) { const e = String(body.edition).trim().toLowerCase(); if (e !== "java" && e !== "bedrock") return { ok:false, error:"Edition must be Java or Bedrock" }; if (e !== (c.edition || "java") && body.port === undefined && c.port === 25565 && e === "bedrock") c.port = 19132; else if (e === "java" && c.port === 19132 && body.port === undefined) c.port = 25565; c.edition = e; }
  if (body.password !== undefined) { const p = String(body.password); if (!p || p.length > 100) return { ok: false, error: "Invalid password" }; c.password = p; }
  if (body.host !== undefined) { const h = String(body.host).trim().toLowerCase(); if (!/^[a-z0-9.-]{1,253}$/.test(h)) return { ok: false, error: "Invalid host" }; c.host = h; }
  if (body.port !== undefined) { const n = Number(body.port); if (!Number.isInteger(n) || n < 1 || n > 65535) return { ok: false, error: "Invalid port" }; c.port = n; }
  for (const [key, min, max] of [["disconnectInterval",0,86400000],["routeDelay",0,600000],["loginDelay",0,60000]]) {
    if (body[key] !== undefined) { const n = Number(body[key]); if (!Number.isFinite(n) || n < min || n > max) return { ok:false, error:`Invalid ${key}` }; c[key] = Math.round(n); }
  }
  if (body.reconnectDelay !== undefined) { const n = Number(body.reconnectDelay); if (!Number.isFinite(n) || n < 3000 || n > 86400000) return { ok:false, error:"Invalid reconnect delay (3-86400 seconds)" }; c.reconnectDelay = Math.round(n); }
  if (!saveConfigs()) return { ok:false, error:"Could not save settings on server" };
  if (body.monitorEnabled !== undefined) { if (body.monitorEnabled) startMonitor(id); else stopMonitor(id); }
  return { ok: true };
}

const app = express(); app.use(express.json());
app.get("/", (req,res) => { if (!isAuthed(req)) return res.sendFile(path.join(__dirname,"public","login.html")); res.sendFile(path.join(__dirname,"public","index.html")); });
app.use(express.static(path.join(__dirname,"public")));
app.post("/login", (req,res) => {
  if (String(req.body?.password||"") !== PANEL_PASSWORD) return res.status(401).json({ok:false,error:"Wrong panel password"});
  const token = signSession({ iat: Date.now() });
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  res.setHeader("Set-Cookie",`gpmc_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}${secure}`);
  res.json({ok:true});
});
app.post("/logout", (req,res) => {
  res.setHeader("Set-Cookie","gpmc_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0");
  res.json({ok:true});
});
app.get("/health",(_req,res)=>res.status(200).send("GamerPointMC Bot Panel OK"));
app.get("/api/config",requireAuth,(_req,res)=>res.json({ok:true,bots:state()}));
app.get("/api/state",requireAuth,(_req,res)=>res.json({ok:true,bots:state()}));
app.get("/api/logs/:id",requireAuth,(req,res)=>{if(!bots[req.params.id])return res.status(404).json({ok:false,error:"Unknown bot"});res.json({ok:true,log:bots[req.params.id].log});});
app.get("/api/logs/all",requireAuth,(_req,res)=>{const entries=[];for(const id of Object.keys(bots))for(const line of bots[id].log)entries.push({id,line});entries.sort((a,b)=>a.line.localeCompare(b.line));res.json({ok:true,entries});});
app.post("/api/logs/all/clear",requireAuth,(_req,res)=>{for(const id of Object.keys(bots))bots[id].log=[];if(wss)wss.clients.forEach(ws=>{if(ws.readyState===WebSocket.OPEN&&ws.authed)ws.send(JSON.stringify({type:"clear-all"}));});res.json({ok:true});});
app.post("/api/bots/start-all",requireAuth,(req,res)=>{
  const requested=Number(req.body?.count || Object.keys(bots).length);
  if(!Number.isInteger(requested)||requested<1||requested>Object.keys(bots).length)return res.status(400).json({ok:false,error:`Choose between 1 and ${Object.keys(bots).length} bots`});
  const results=Object.keys(bots).slice(0,requested).map(id=>({id,...(bots[id].proc?{ok:true,alreadyRunning:true}:startBot(id))}));
  broadcastState();res.json({ok:true,results,started:results.filter(x=>x.ok&&!x.alreadyRunning).length});
});
app.post("/api/bots/stop-all",requireAuth,(req,res)=>{
  const results=Object.keys(bots).map(id=>({id,...(bots[id].proc?stopBot(id):{ok:true,alreadyStopped:true})}));
  res.json({ok:true,results});
});
app.post("/api/global-config",requireAuth,(req,res)=>{
  const body=req.body||{}, updates={};
  if(body.edition!==undefined){const e=String(body.edition).toLowerCase();if(!["java","bedrock"].includes(e))return res.status(400).json({ok:false,error:"Edition must be Java or Bedrock"});updates.edition=e;if(body.port===undefined)updates.port=e==="bedrock"?19132:25565;}
  if(body.host!==undefined){const h=String(body.host).trim().toLowerCase();if(!/^[a-z0-9.-]{1,253}$/.test(h))return res.status(400).json({ok:false,error:"Invalid host"});updates.host=h;}
  if(body.port!==undefined){const n=Number(body.port);if(!Number.isInteger(n)||n<1||n>65535)return res.status(400).json({ok:false,error:"Invalid port"});updates.port=n;}
  if(body.password!==undefined){const p=String(body.password);if(!p||p.length>100)return res.status(400).json({ok:false,error:"Invalid password"});updates.password=p;}
  for(const [key,min,max] of [["disconnectInterval",0,86400000],["reconnectDelay",3000,86400000],["routeDelay",0,600000],["loginDelay",0,60000]])if(body[key]!==undefined){const n=Number(body[key]);if(!Number.isFinite(n)||n<min||n>max)return res.status(400).json({ok:false,error:`Invalid ${key}`});updates[key]=Math.round(n);}
  if(!Object.keys(updates).length)return res.status(400).json({ok:false,error:"No global settings supplied"});
  for(const c of Object.values(configs))Object.assign(c,updates);
  if(!saveConfigs())return res.status(500).json({ok:false,error:"Could not save global settings"});
  for(const id of Object.keys(bots))if(bots[id].proc){stopBot(id);setTimeout(()=>{if(!bots[id].proc)startBot(id);},1200);}
  broadcastState();res.json({ok:true,updated:Object.keys(bots).length,settings:updates});
});
app.post("/api/bots/:id/start",requireAuth,(req,res)=>{const id=req.params.id;if(!bots[id])return res.status(404).json({ok:false,error:"Unknown bot"});res.json(startBot(id));});
app.post("/api/bots/:id/stop",requireAuth,(req,res)=>res.json(stopBot(req.params.id)));
app.post("/api/bots/:id/login-off",requireAuth,(req,res)=>{ const id=req.params.id,b=bots[id]; if(!b)return res.status(404).json({ok:false,error:"Unknown bot"}); b.loginOff=true; configs[id].autoAuthEnabled=false; if(!saveConfigs())return res.status(500).json({ok:false,error:"Could not save Login Off state"}); if(b.proc?.stdin&&!b.proc.stdin.destroyed)b.proc.stdin.write("AUTH:OFF\n"); addLog(id,"[panel] AUTO LOGIN/REGISTER OFF. Bot and monitor remain running."); broadcastState(); res.json({ok:true,loginOff:true}); });
app.post("/api/bots/:id/login-on",requireAuth,(req,res)=>{ const id=req.params.id,b=bots[id]; if(!b)return res.status(404).json({ok:false,error:"Unknown bot"}); b.loginOff=false; configs[id].autoAuthEnabled=true; if(!saveConfigs())return res.status(500).json({ok:false,error:"Could not save Login On state"}); if(b.proc?.stdin&&!b.proc.stdin.destroyed)b.proc.stdin.write("AUTH:ON\n"); addLog(id,"[panel] AUTO LOGIN/REGISTER ON. Bot keeps its current running state."); broadcastState(); res.json({ok:true,loginOff:false}); });
async function readServerStatus(c) {
  const host = c.host;
  const edition = c.edition || "java";
  const address = host + ":" + c.port;
  // Status providers can be slow when many bots are monitored. Allow up to 12 seconds.
  const response = await fetch(STATUS_API + "/" + edition + "/" + encodeURIComponent(address), { signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error("Status service HTTP " + response.status);
  const data = await response.json();
  if (!data.players || data.players.online == null || data.players.max == null) throw new Error("Status response did not include a valid player count");
  const count = Number(data.players.online), max = Number(data.players.max);
  if (!Number.isFinite(count) || !Number.isFinite(max) || count < 0 || max < 0) throw new Error("Status response contained an invalid player count");
  // Only exactly 0 / 0 is offline. 0 / 100 is ONLINE.
  return { offline: count === 0 && max === 0, count, max };
}
async function checkMonitor(id) {
  const b=bots[id], c=configs[id];
  if (!b?.monitor || b.checking) return;
  b.checking=true;
  try {
    const s=await readServerStatus(c);
    // A Login Off or per-bot monitor stop may happen while the HTTP request is in flight.
    // Re-check the switch before taking any automatic action.
    if (!b.monitor) return;
    b.players=s.count + " / " + s.max;
    if (s.offline) {
      b.status="offline";
      if (!b.proc) { addLog(id,"[STATUS] Players 0 / 0 — server offline; starting bot."); startBot(id); }
      else addLog(id,"[STATUS] Players 0 / 0 — server offline; bot is already running.");
    } else {
      b.status="online";
      if (b.proc) { addLog(id,"[STATUS] Players " + s.count + " / " + s.max + " — server online; stopping bot."); stopBot(id); }
      else addLog(id,"[STATUS] Players " + s.count + " / " + s.max + " — server online; bot is stopped.");
    }
  } catch(e) {
    b.status="unknown"; b.players="unknown";
    addLog(id,"[STATUS] Check failed; no automatic action taken: " + e.message);
  } finally { b.checking=false; broadcastState(); }
}
function startMonitor(id) {
  const b=bots[id];
  if (!b) return {ok:false,error:"Unknown bot"};
  if (b.monitor) return {ok:true};
  const botIndex=Object.keys(bots).indexOf(id);
  // Spread checks across the fleet instead of hitting the status API simultaneously.
  b.monitor=setInterval(()=>setTimeout(()=>checkMonitor(id),botIndex*350),15000);
  b.status="checking";
  addLog(id,"[STATUS] Automatic server monitoring enabled (checks every 15 seconds).");
  setTimeout(()=>checkMonitor(id),botIndex*350);
  broadcastState();
  return {ok:true};
}
function stopMonitor(id) { const b=bots[id]; if(!b)return; if(b.monitor)clearInterval(b.monitor); b.monitor=null; b.status="monitor off"; broadcastState(); }
app.post("/api/monitor/all",requireAuth,(req,res)=>{ const enabled=!!req.body?.enabled; for(const id of Object.keys(bots)){ if(enabled) startMonitor(id); else stopMonitor(id); } broadcastState(); res.json({ok:true,enabled}); });
app.post("/api/bots/:id/monitor/start",requireAuth,(req,res)=>res.json(startMonitor(req.params.id)));
app.post("/api/bots/:id/monitor/stop",requireAuth,(req,res)=>{stopMonitor(req.params.id);addLog(req.params.id,"[STATUS] Player Status Auto Mode disabled.");res.json({ok:true});});
app.post("/api/bots/:id/send",requireAuth,(req,res)=>{
  const b=bots[req.params.id];
  if(!b) return res.status(404).json({ok:false,error:"Unknown bot"});
  if(!b.proc || !b.proc.stdin || b.proc.stdin.destroyed) return res.status(400).json({ok:false,error:"Bot is not running"});
  const text=String(req.body?.text||"").trim();
  const type=String(req.body?.type||"chat").toLowerCase();
  if(!text || text.length>500) return res.status(400).json({ok:false,error:"Message/command must be 1-500 characters"});
  if(type!=="chat" && type!=="command") return res.status(400).json({ok:false,error:"Invalid send type"});
  const payload=`${type === "command" ? "CMD:" : "CHAT:"}${text.replace(/\r?\n/g," ")}\n`;
  try { b.proc.stdin.write(payload); addLog(req.params.id, `[panel] Sent ${type}: ${text}`); res.json({ok:true}); }
  catch(e) { res.status(500).json({ok:false,error:e.message}); }
});
app.post("/api/send-all",requireAuth,(req,res)=>{
  const text=String(req.body?.text||"").trim(),type=String(req.body?.type||"chat").toLowerCase();
  if(!text||text.length>500)return res.status(400).json({ok:false,error:"Message/command must be 1-500 characters"});
  if(type!=="chat"&&type!=="command")return res.status(400).json({ok:false,error:"Invalid send type"});
  const payload=(type==="command"?"CMD:":"CHAT:")+text.replace(/\r?\n/g," ")+"\n";
  const results=[];
  for(const id of Object.keys(bots)){const b=bots[id];if(!b.proc||!b.proc.stdin||b.proc.stdin.destroyed){results.push({id,ok:false,error:"Bot is not running"});continue;}try{b.proc.stdin.write(payload);addLog(id,"[panel] Sent to all bots — "+type+": "+text);results.push({id,ok:true});}catch(e){results.push({id,ok:false,error:e.message});}}
  res.json({ok:true,results,sent:results.filter(x=>x.ok).length});
});
app.post("/api/bots/:id/clear",requireAuth,(req,res)=>{
  const b=bots[req.params.id]; if(!b) return res.status(404).json({ok:false,error:"Unknown bot"});
  b.log=[]; if(wss) wss.clients.forEach(ws=>{if(ws.readyState===WebSocket.OPEN&&ws.authed) ws.send(JSON.stringify({type:"clear",id:req.params.id}));}); res.json({ok:true});
});
app.post("/api/bots/:id/config",requireAuth,(req,res)=>{const id=req.params.id;const r=updateConfig(id,req.body||{});if(!r.ok)return res.status(400).json(r);addLog(id,"[panel] Settings updated");if(bots[id].monitor){clearInterval(bots[id].monitor);const botIndex=Object.keys(bots).indexOf(id);bots[id].monitor=setInterval(()=>setTimeout(()=>checkMonitor(id),botIndex*350),15000);addLog(id,"[STATUS] Monitoring continues every 15 seconds.");}broadcastState();if(bots[id].proc){stopBot(id);setTimeout(()=>{if(!bots[id].proc)startBot(id);},1200);}res.json(r);});

const server=http.createServer(app); let wss; wss=new WebSocket.Server({server,path:"/ws"});
wss.on("connection",(ws,req)=>{ws.authed=isAuthed(req);if(!ws.authed)return ws.close(1008,"Unauthorized");ws.send(JSON.stringify({type:"state",bots:state()}));for(const id of Object.keys(bots))for(const line of bots[id].log.slice(-100))ws.send(JSON.stringify({type:"log",id,line}));});
server.listen(PORT,"0.0.0.0",()=>{
  console.log(`GamerPointMC panel listening on 0.0.0.0:${PORT}`);
  // Monitoring stays OFF after every panel restart; users enable it manually.
});
