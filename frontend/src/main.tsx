import React, {useEffect,useRef,useState} from "react";
import {createRoot} from "react-dom/client";
import "./style.css";

interface Clip {id:string;start:number;end:number;peak:number;score:number;act:string;enabled:boolean}
interface Signal {time:number;audio:number;visual:number;score:number}
interface Match {id:string;name:string;duration:number;clips:Clip[];signals:Signal[];persona:string;aspect:string;revision:number}
const personas=["Hype Esports Caster","Tactical Analyst","Documentary Storyteller","Meme/Montage Mode"];
const acts=["Setup","Turning Point","Climax","Finale"];
const colors=["#c6f66c","#92b6fa","#fdab83","#d2adff"];
const apiOrigin=(import.meta.env.VITE_API_ORIGIN??"").replace(/\/+$/,"");
const time=(n:number)=>Math.floor(n/60).toString().padStart(2,"0")+":"+(Math.floor(n)%60).toString().padStart(2,"0");
async function api<T>(url:string,init?:RequestInit):Promise<T>{
  const response=await fetch(apiOrigin+url,init);
  if(!response.ok){const err=await response.json().catch(()=>null);throw Error(typeof err?.detail==="string"?err.detail:"Request failed ("+response.status+")");}
  return response.json();
}
function App(){
  const [match,set]=useState<Match|null>(null),[selected,select]=useState(""),[busy,status]=useState("Opening studio"),[error,fail]=useState(""),[dirty,mark]=useState(false),[output,result]=useState(""),[recording,record]=useState(false),[clock,tick]=useState(0);
  const input=useRef<HTMLInputElement>(null), video=useRef<HTMLVideoElement>(null), recorder=useRef<MediaRecorder|null>(null);
  const clip=match?.clips.find(c=>c.id===selected), base="/api/projects/"+match?.id;
  function open(m:Match){set(m);select(m.clips[0]?.id??"");mark(false);result("");localStorage.setItem("apex-match",m.id)}
  useEffect(()=>{let live=true;const saved=localStorage.getItem("apex-match");
    (async()=>{let m:Match;if(saved){try{m=await api("/api/projects/"+saved)}catch{m=await api("/api/demo",{method:"POST"})}}else m=await api("/api/demo",{method:"POST"});if(live)open(m)})().catch(e=>live&&fail(String(e))).finally(()=>live&&status(""));
    return ()=>{live=false;const r=recorder.current;if(r){r.onstop=null;r.stream.getTracks().forEach(t=>t.stop());if(r.state!=="inactive")r.stop()}}
  },[]);
  useEffect(()=>{if(video.current&&clip&&!output)video.current.currentTime=clip.start},[selected,match?.id,output,clip?.start]); // seek the source after a selection or trim
  async function task(label:string,fn:()=>Promise<void>){status(label);fail("");try{await fn()}catch(e){fail(e instanceof Error?e.message:String(e))}finally{status("")}}
  function change(patch:Partial<Match>){if(match){set({...match,...patch});mark(true);result("")}}
  function update(id:string,patch:Partial<Clip>){change({clips:match?.clips.map(c=>c.id===id?{...c,...patch}:c)})}
  function move(direction:number){if(!match)return;const list=[...match.clips],i=list.findIndex(c=>c.id===selected),j=i+direction;if(j<0||j>=list.length)return;[list[i],list[j]]=[list[j],list[i]];change({clips:list})}
  async function save(){if(!match)throw Error("Open a match first");if(!dirty)return match;const m=await api<Match>(base,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(match)});set(m);mark(false);return m}
  function upload(file:File){void task("Analyzing footage",async()=>{const data=new FormData();data.append("file",file);open(await api("/api/projects",{method:"POST",body:data}))})}
  function capture(){if(recording){recorder.current?.stop();return}
    void task("Selecting capture",async()=>{if(!navigator.mediaDevices?.getDisplayMedia||!window.MediaRecorder)throw Error("Screen capture requires a supported browser on localhost or HTTPS.");
    const stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:true});
    try{const format=["video/webm;codecs=vp9,opus","video/webm","video/mp4"].find(t=>MediaRecorder.isTypeSupported(t));
    const r=new MediaRecorder(stream,format?{mimeType:format}:undefined);recorder.current=r;const chunks:BlobPart[]=[];
    r.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
    r.onstop=()=>{stream.getTracks().forEach(t=>t.stop());recorder.current=null;record(false);const ext=r.mimeType.includes("mp4")?"mp4":"webm";upload(new File(chunks,"Session capture."+ext,{type:r.mimeType}))};
    stream.getVideoTracks()[0].onended=()=>{if(r.state!=="inactive")r.stop()};r.start(1000);record(true)
    }catch(e){stream.getTracks().forEach(t=>t.stop());throw e}})}
  function exportReel(single=false){void task("Rendering "+(single?"clip":"reel"),async()=>{const m=await save();const {url}=await api<{url:string}>(base+"/export?revision="+m.revision+(single?"&clip="+selected:""),{method:"POST"});result(url)})}
  const locked=Boolean(busy)||recording, active=match?.clips.filter(c=>c.enabled)??[];
  return <main>
    <header><strong className="brand"><i className="logo">◢</i> APEX<span>CUT</span></strong><span className="workspace">/ &nbsp; REPLAY STUDIO</span><span className="local"><i/> Local workspace</span></header>
    <div className="shell">
    <div className="eyebrow mb-2">MATCH WORKSPACE</div>
    <div className="headrow"><div><h1>{match?.name??"Replay studio"}</h1><p className="meta">{match?time(match.duration)+" source footage　/　"+match.clips.length+" detected moments":"Preparing match workspace"}</p></div>
    <div className="actions"><button disabled={locked} onClick={()=>input.current?.click()}>＋ Import footage</button><button disabled={!!busy} onClick={capture}><b className="record">●</b> {recording?"Stop recording":"Record session"}</button></div></div>
    <input hidden type="file" ref={input} accept=".mp4,.webm,.mkv" onChange={e=>{const f=e.target.files?.[0];if(f)upload(f);e.target.value=""}}/>
    {busy&&<p role="status" className="notice">{busy}…</p>}{error&&<p className="notice error" role="alert">{error}</p>}
    <fieldset disabled={locked||!match}><div className="gridroom"><section className="monitor"><div className="bar"><h2><em/> Program monitor</h2><span className="micro">{output?"RENDERED OUTPUT":"SOURCE PREVIEW"}</span></div>
    <div className={"screen "+(match?.aspect==="9:16"?"vertical":"")}><video controls playsInline ref={video} src={output?apiOrigin+output:match?apiOrigin+base+"/media/preview.mp4":undefined} onTimeUpdate={()=>{const v=video.current;if(v){tick(v.currentTime);if(!output&&clip&&!v.paused&&v.currentTime>=clip.end){v.pause();v.currentTime=clip.start}}}}/></div>
    <div className="monitorfoot"><span className="time">{time(clock)} <small>/ {time(output?(video.current?.duration||0):(match?.duration??0))}</small></span><div className="switch">{["16:9","9:16"].map(a=><button key={a} className={match?.aspect===a?"chosen":""} onClick={()=>change({aspect:a})}>{a}</button>)}</div></div>
    {output&&<div className="download"><a href={apiOrigin+output+"?download=true"} download>Download MP4 ↓</a><button onClick={()=>result("")}>Back to source</button></div>}</section>
    <aside><div className="bar"><h2><em/> Clip inspector</h2></div>{clip&&<div className="inspect"><div className="eyebrow">{clip.id.toUpperCase()}　/　STORY BEAT</div><h3>{clip.act}</h3>
    <div className="score"><span>Excitement score</span><strong>{clip.score}<small> / 100</small></strong></div><div className="meter"><i style={{width:clip.score+"%"}}/></div>
    <div className="trims">{(["start","end"] as const).map(k=><label key={k}>{k==="start"?"Trim in":"Trim out"} · s<input key={clip.id+k+clip[k]} type="number" step=".05" min="0" max={match?.duration} defaultValue={clip[k]} onBlur={e=>{const n=e.currentTarget.valueAsNumber;if(!Number.isFinite(n)||n<0||n>(match?.duration??0)||(k==="start"?clip.end-n:n-clip.start)<.24){e.currentTarget.value=String(clip[k]);fail("Choose a trim inside the recording with at least 0.24 seconds of footage.")}else if(n!==clip[k])update(clip.id,{[k]:n})}}/></label>)}</div>
    <label className="include"><input type="checkbox" checked={clip.enabled} onChange={e=>update(clip.id,{enabled:e.target.checked})}/> Include in reel</label>
    <div className="clip-actions"><button onClick={()=>move(-1)} disabled={match?.clips[0].id===selected} aria-label="Move clip earlier">←</button><button onClick={()=>move(1)} disabled={match?.clips.at(-1)?.id===selected} aria-label="Move clip later">→</button><button onClick={()=>exportReel(true)}>Export clip</button></div></div>}</aside>
    </div><section className="timeline"><div className="bar"><h2><em/> Story timeline</h2><span className="micro">{active.length} CLIPS　/　{time(active.reduce((n,c)=>n+c.end-c.start,0))}</span></div>
    <div className="beats">{match?.clips.map((c,i)=><button key={c.id} style={{"--accent":colors[acts.indexOf(c.act)],opacity:c.enabled?1:.5} as React.CSSProperties} className={"beat "+(selected===c.id?"selected":"")} onClick={()=>{select(c.id);result("")}}><small>BEAT {String(i+1).padStart(2,"0")}</small><strong>{c.act}</strong><span>{time(c.start)} – {time(c.end)}</span><div className="wave" aria-hidden>{match.signals.filter(s=>s.time>=c.start&&s.time<=c.end).slice(0,72).map(s=><i key={s.time} style={{height:(12+s.score*.86)+"%"}}/>)}</div></button>)}</div></section>
    <footer><label>Caster persona<select value={match?.persona??personas[0]} onChange={e=>change({persona:e.target.value})}>{personas.map(p=><option key={p}>{p}</option>)}</select></label><div className="actions"><button disabled={!dirty} onClick={()=>void task("Saving edits",async()=>{await save()})}>{dirty?"Save edits":"Edits saved"}</button><button disabled={!active.length} className="primary" onClick={()=>exportReel()}>Export reel ↗</button></div></footer>
    <div className="bottom"><button onClick={()=>void task("Opening demo",async()=>open(await api("/api/demo",{method:"POST"})))}>Open demo match</button>{match&&<button onClick={()=>void task("Preparing breakdown",async()=>{await save();const a=document.createElement("a");a.href=apiOrigin+base+"/media/project_manifest.json?download=true";a.download="project_manifest.json";a.click()})}>Download match JSON ↓</button>}</div></fieldset></div></main>
}
createRoot(document.getElementById("root")!).render(<App/>);
