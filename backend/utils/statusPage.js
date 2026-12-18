// Self-contained status dashboard served at GET /status. No external assets.
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>JATA API Status</title>
<style>
:root{--bg:#f6f7f5;--card:#fff;--fg:#1c1f1d;--mut:#6b726d;--ok:#1a7f4b;--bad:#c0392b;--warn:#b7791f;--bd:#e2e5e1}
@media(prefers-color-scheme:dark){:root{--bg:#141614;--card:#1e211f;--fg:#e9ece9;--mut:#9aa39d;--bd:#2c302d;--ok:#3ecf8e;--bad:#ff6b5b;--warn:#e5b45a}}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--fg);padding:16px;max-width:760px;margin:auto}
h1{font-size:20px;margin:8px 0 2px}.sub{color:var(--mut);font-size:13px;margin-bottom:14px}
.banner{padding:14px 16px;border-radius:10px;font-weight:600;margin-bottom:14px;color:#fff}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}
.card{background:var(--card);border:1px solid var(--bd);border-radius:10px;padding:12px 14px}
.card h2{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--mut);margin:0 0 6px}
.big{font-size:22px;font-weight:600}.ok{color:var(--ok)}.bad{color:var(--bad)}.warn{color:var(--warn)}
.row{display:flex;justify-content:space-between;font-size:14px;padding:2px 0}.row span:first-child{color:var(--mut)}
svg{width:100%;height:40px;display:block;margin-top:6px}
input{width:100%;padding:8px;border:1px solid var(--bd);border-radius:6px;background:var(--bg);color:var(--fg)}
button{margin-top:6px;padding:7px 12px;border:0;border-radius:6px;background:var(--fg);color:var(--bg);cursor:pointer}
</style></head><body>
<h1>JATA Ayurveda API</h1><div class="sub" id="upd">Loading…</div>
<div class="banner" id="banner" style="background:var(--mut)">Checking…</div>
<div class="grid">
 <div class="card"><h2>Liveness</h2><div class="big" id="live">–</div><div class="row"><span>Uptime</span><span id="up">–</span></div></div>
 <div class="card"><h2>Readiness</h2><div class="big" id="ready">–</div><div class="row"><span>Database</span><span id="dbs">–</span></div><div class="row"><span>Latency</span><span id="lat">–</span></div><svg id="spark" viewBox="0 0 120 40" preserveAspectRatio="none"><polyline id="line" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></div>
 <div class="card"><h2>Startup</h2><div class="row"><span>DB</span><span id="s-db">–</span></div><div class="row"><span>Admin seed</span><span id="s-admin">–</span></div><div class="row"><span>Job queue</span><span id="s-agenda">–</span></div></div>
 <div class="card"><h2>Runtime (needs token)</h2><div class="row"><span>Loop delay p99</span><span id="m-loop">–</span></div><div class="row"><span>Memory (RSS)</span><span id="m-mem">–</span></div><div class="row"><span>Listen time</span><span id="m-listen">–</span></div>
  <input id="tok" type="password" placeholder="METRICS_TOKEN (optional)"><button id="save">Save</button></div>
</div>
<script>
const $=id=>document.getElementById(id),hist=[];
const set=(id,t,c)=>{const e=$(id);e.textContent=t;e.className=(e.className.split(" ").filter(x=>!/^(ok|bad|warn)$/.test(x)).join(" ")+(c?" "+c:"")).trim()};
const st=s=>s==="ok"?["ok","ok"]:s==="failed"?["failed","bad"]:["pending","warn"];
const dur=s=>s>3600?Math.floor(s/3600)+"h "+Math.floor(s%3600/60)+"m":s>60?Math.floor(s/60)+"m "+s%60+"s":s+"s";
async function j(p,h){const r=await fetch(p,{headers:h,cache:"no-store"});let b=null;try{b=await r.json()}catch(e){}return{ok:r.ok,status:r.status,body:b}}
async function tick(){
 let live,ready;
 try{live=await j("/healthz");ready=await j("/readyz")}catch(e){live=ready={ok:false,body:null}}
 set("live",live.ok?"Up":"Down",live.ok?"ok":"bad");
 if(live.ok)set("up",dur(live.body.uptimeSec));
 set("ready",ready.ok?"Ready":"Not ready",ready.ok?"ok":"bad");
 const b=ready.body||{},db=b.db||{};
 set("dbs",db.ok?"connected":(db.error||"unknown"),db.ok?"ok":"bad");
 set("lat",db.ok?db.latencyMs+" ms":"–");
 if(db.ok){hist.push(db.latencyMs);if(hist.length>30)hist.shift();const mx=Math.max(20,...hist);$("line").setAttribute("points",hist.map((v,i)=>(i*120/29)+","+(38-v/mx*36)).join(" "))}
 const s=b.startup||{};for(const k of["db","admin","agenda"]){const[t,c]=st(s[k]);set("s-"+k,t,c)}
 const ban=$("banner");
 if(!live.ok){ban.textContent="API unreachable";ban.style.background="var(--bad)"}
 else if(!ready.ok){ban.textContent="API running, database not ready";ban.style.background="var(--warn)"}
 else if(s.agenda==="failed"||s.admin==="failed"){ban.textContent="Operational, with degraded background services";ban.style.background="var(--warn)"}
 else{ban.textContent="All systems operational";ban.style.background="var(--ok)"}
 const t=sessionStorage.getItem("mt");
 if(t){const m=await j("/metrics",{"x-metrics-token":t});
  if(m.ok){set("m-loop",m.body.eventLoopDelayMs.p99+" ms",m.body.eventLoopDelayMs.p99>500?"warn":"");set("m-mem",m.body.memoryMB.rss+" MB");set("m-listen",(m.body.startup.timings.listening??"–")+" ms")}
  else set("m-loop","token rejected","bad")}
 $("upd").textContent="Updated "+new Date().toLocaleTimeString()+" · refreshes every 10s";
}
$("save").onclick=()=>{sessionStorage.setItem("mt",$("tok").value.trim());$("tok").value="";tick()};
tick();setInterval(tick,10000);
</script></body></html>`;

module.exports = function statusPage(req, res) {
  // Route-specific CSP: this page has inline script/style and only calls its own origin.
  res.set(
    "Content-Security-Policy",
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'"
  );
  res.set("Cache-Control", "no-store");
  res.type("html").send(html);
};
