let bedrock;
try {
  bedrock = require("bedrock-protocol");
} catch (error) {
  console.error("[Bedrock] The optional bedrock-protocol package is not installed.");
  console.error("[Bedrock] Install it with: npm run install:bedrock");
  console.error("[Bedrock] On Android/Termux, its native RakNet dependency may not compile; Java Edition works without it.");
  process.exit(1);
}
const { randomUUID } = require("crypto");
const HOST=process.env.BOT_HOST||"localhost", PORT=Number(process.env.BOT_PORT||19132), USERNAME=process.env.BOT_NAME||"Bot", PASSWORD=process.env.BOT_PASSWORD||"", TARGET="lobby";
const RECONNECT_DELAY=Math.max(3000,Number(process.env.RECONNECT_DELAY_MS||60000)), LOGIN_DELAY=Math.max(0,Number(process.env.LOGIN_DELAY_MS||1500)), ROUTE_DELAY=Math.max(0,Number(process.env.ROUTE_DELAY_MS||10000));
let client=null, reconnectTimer=null, stopping=false, loginSent=false, routeSent=true;
let autoAuthEnabled=String(process.env.AUTO_AUTH||"true").toLowerCase()!=="false";
const log=m=>console.log(`[${USERNAME}] ${m}`);
function command(value){ if(!client||stopping)return; const uuid=randomUUID(); try{client.queue("command_request",{command:value.startsWith("/")?value:`/${value}`,origin:{type:"player",uuid,request_id:"",player_entity_id:0n},internal:false,version:"latest"});log(`Command sent: ${value}`);}catch(e){log(`Command failed: ${e.message}`);} }
function sendInput(line){const s=String(line||"").trim();if(s==="AUTH:OFF"){autoAuthEnabled=false;log("Automatic /login and /register disabled.");return;}if(s==="AUTH:ON"){autoAuthEnabled=true;log("Automatic /login and /register enabled.");return;}if(s.startsWith("CMD:"))command(s.slice(4).trim());else if(s.startsWith("CHAT:")&&client){try{client.queue("text",{type:"chat",needs_translation:false,source_name:USERNAME,xuid:"",platform_chat_id:"",filtered_message:"",message:s.slice(5).trim()});}catch(e){log(e.message);}}}
process.stdin.setEncoding("utf8");let buffer="";process.stdin.on("data",chunk=>{buffer+=chunk;const lines=buffer.split(/\r?\n/);buffer=lines.pop()||"";lines.forEach(sendInput);});
function schedule(){if(stopping||reconnectTimer)return;reconnectTimer=setTimeout(()=>{reconnectTimer=null;connect();},RECONNECT_DELAY);log(`Reconnect scheduled in ${Math.round(RECONNECT_DELAY/1000)} seconds.`);}
function connect(){if(stopping)return;loginSent=false;routeSent=true;log(`Connecting to Bedrock ${HOST}:${PORT}`);try{client=bedrock.createClient({host:HOST,port:PORT,username:USERNAME,offline:true});}catch(e){log(e.message);return schedule();}
client.on("join",()=>{log("Bedrock session joined.");setTimeout(()=>{if(autoAuthEnabled&&!loginSent&&PASSWORD){loginSent=true;command(`login ${PASSWORD}`);}},LOGIN_DELAY);if(!routeSent)setTimeout(()=>{if(!stopping&&!routeSent){command(`server ${TARGET}`);routeSent=true;}},ROUTE_DELAY);});
client.on("text",p=>{const msg=String(p.message||"");log(`[CHAT] ${msg}`);const t=msg.toLowerCase();if((t.includes("please register")||t.includes("use /register"))&&!loginSent&&PASSWORD&&autoAuthEnabled){loginSent=true;command(`register ${PASSWORD} ${PASSWORD}`);}else if((t.includes("please login")||t.includes("use /login"))&&!loginSent&&PASSWORD&&autoAuthEnabled){loginSent=true;command(`login ${PASSWORD}`);}if(t.includes("login successful")||t.includes("logged in")){if(!routeSent&&TARGET!=="hub"&&TARGET!=="lobby"){setTimeout(()=>{command(`server ${TARGET}`);routeSent=true;},ROUTE_DELAY);}}});
client.on("command_output",p=>log(`[COMMAND OUTPUT] ${p.output||p.message||"Command response received"}`));client.on("error",e=>log(`Error: ${e.stack||e.message||e}`));client.on("close",()=>{log("Disconnected.");client=null;schedule();});}
process.on("SIGTERM",()=>{stopping=true;if(reconnectTimer)clearTimeout(reconnectTimer);try{client?.close();}catch{}setTimeout(()=>process.exit(0),300);});process.on("SIGINT",()=>process.emit("SIGTERM"));connect();
