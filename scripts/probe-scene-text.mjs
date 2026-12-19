#!/usr/bin/env node
// Read-only live-device probe for the restricted Scene text runtime.
import { CdpConnection, discoverCodexTarget } from '../src/cdp.mjs';

const port = Number(process.argv[2] || 9337);
const id = String(process.argv[3] || '');
const target = await discoverCodexTarget(port);
if (!target?.webSocketDebuggerUrl) throw new Error(`No Codex renderer on loopback port ${port}`);
const connection = await new CdpConnection(target.webSocketDebuggerUrl).connect();
try {
  const expression = `(()=>{const p=window.__CODEX_LIVEWALL_SCENE__?.runtime.player(${JSON.stringify(id)});if(!p)return null;return {observedAt:new Date().toISOString(),status:p.status(),texts:p.layers.filter(l=>l.type==='text').map(l=>({name:l.object.name,profile:l.profile,text:l.lastText,width:l.width,height:l.height,blurRadius:l.blurRadius,font:l.family,pixelChecksum:Array.from(l.context.getImageData(0,0,l.width,l.height).data).reduce((s,v)=>(s+v)%1000000007,0)}))}})()`;
  const reply = await connection.send('Runtime.evaluate', { expression, returnByValue: true });
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.text || 'Probe evaluation failed');
  console.log(JSON.stringify(reply.result?.value ?? null, null, 2));
} finally { connection.close(); }
