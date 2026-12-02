import { FFmpeg, FFFSType } from "@ffmpeg/ffmpeg";
import core from "@ffmpeg/core?url";
import wasm from "@ffmpeg/core/wasm?url";
import synthesize from "espeak-ng";
import speechWasm from "espeak-ng/dist/espeak-ng.wasm?url";

export interface Clip {id:string;start:number;end:number;peak:number;score:number;act:string;enabled:boolean}
export interface Signal {time:number;audio:number;visual:number;score:number}
export interface Match {id:string;name:string;duration:number;audio:boolean;clips:Clip[];signals:Signal[];persona:string;aspect:string}
export const personas=["Hype Esports Caster","Tactical Analyst","Documentary Storyteller","Meme/Montage Mode"];
export const acts=["Setup","Turning Point","Climax","Finale"];
const lines=[
  ["Here we go! The pressure is building already.","What a swing! This changes everything.","Unbelievable! Everything comes down to this play.","One last surge to close it out!"],
  ["Watch the early tempo establish control.","The pressure shifts and a new opportunity opens.","Activity peaks here. Timing makes the difference.","The closing sequence brings the pace under control."],
  ["Every match begins with a moment of possibility.","Then the rhythm begins to change.","For one instant everything happens at once.","The final moments leave their own impression."],
  ["Chat, the warmup just got serious.","Wait. That was absolutely on purpose.","Peak chaos. Somebody clip that immediately.","Roll credits. The replay has receipts."]
];
const input="/input/gameplay";
type Status=(message:string)=>void;

async function withSource<T>(file:File,signal:AbortSignal,fn:(ff:FFmpeg)=>Promise<T>):Promise<T>{
  signal.throwIfAborted();
  const ff=new FFmpeg();
  const stop=()=>ff.terminate();
  signal.addEventListener("abort",stop,{once:true});
  try{
    await ff.load({coreURL:new URL(core,location.href).href,wasmURL:new URL(wasm,location.href).href});
    await ff.createDir("/input");
    if(!await ff.mount(FFFSType.WORKERFS,{blobs:[{name:"gameplay",data:file}]},"/input"))throw Error("The browser could not open the recording.");
    return await fn(ff);
  }finally{signal.removeEventListener("abort",stop);ff.terminate()}
}

async function run(ff:FFmpeg,args:string[]){
  let detail="";
  const log=({message}:{message:string})=>{detail=(detail+" "+message).slice(-500)};
  ff.on("log",log);
  try{
    if(await ff.exec(["-v","error","-threads","1",...args]))throw Error("Local media processing failed. "+detail);
  }finally{ff.off("log",log)}
}

async function bytes(ff:FFmpeg,name:string){
  const data=await ff.readFile(name);
  if(typeof data==="string")throw Error("Invalid binary media");
  await ff.deleteFile(name);
  return data;
}

function sequence(rows:Signal[],duration:number):Clip[]{
  const sorted=[...rows].sort((a,b)=>b.score-a.score);
  const peaks:Signal[]=[];
  for(const row of sorted){
    if(peaks.length && row.score<12)break;
    if(peaks.every(other=>Math.abs(other.time-row.time)>8))peaks.push(row);
    if(peaks.length>=Math.min(12,Math.ceil(duration/12)))break;
  }
  peaks.sort((a,b)=>a.time-b.time);
  if(peaks.length>=4){
    const interior=peaks.slice(1,-1);
    const best=interior.reduce((a,b)=>a.score>b.score?a:b);
    peaks.splice(peaks.indexOf(best),1);
    peaks.splice(peaks.length-1,0,best);
  }
  return peaks.map((p,i)=>({id:"c"+(i+1),peak:p.time,score:p.score,start:Math.max(0,p.time-4),end:Math.min(duration,p.time+3),enabled:true,
    act:peaks.length===1?"Climax":i===0?"Setup":i===peaks.length-1?"Finale":i===peaks.length-2?"Climax":"Turning Point"}));
}

function normalize(values:number[]){
  const sorted=[...values].sort((a,b)=>a-b);
  const low=sorted[Math.floor(sorted.length*.25)], high=sorted[Math.floor(sorted.length*.98)];
  return values.map(v=>Math.max(0,Math.min(1,(v-low)/Math.max(.001,high-low))));
}

export function analyze(file:File,signal:AbortSignal,status:Status,durationHint=0){
  return withSource(file,signal,async ff=>{
    let audio=false,video=false,duration=0,details="";
    const inspect=({message}:{message:string})=>{
      details=(details+" "+message).slice(-500);
      if(/Stream #.*Audio:/.test(message))audio=true;
      if(/Stream #.*Video:/.test(message))video=true;
      const stamp=message.match(/Duration: (\d+):(\d+):([\d.]+)/);
      if(stamp)duration=Number(stamp[1])*3600+Number(stamp[2])*60+Number(stamp[3]);
    };
    ff.on("log",inspect);
    try{await ff.exec(["-hide_banner","-i",input])}finally{ff.off("log",inspect)}
    if(!video)throw Error("Could not open the video stream. "+details);
    duration ||= durationHint;
    if(!duration){
      // WebM captures can omit the duration header. Use the final packet timestamp.
      const progress=({message}:{message:string})=>{
        const m=message.match(/out_time_us=(\d+)/);
        if(m)duration=Math.max(duration,Number(m[1])/1e6);
      };
      ff.on("log",progress);
      try{await run(ff,["-i",input,"-map","0:v:0","-c","copy","-progress","pipe:1","-f","null","-"])}finally{ff.off("log",progress)}
    }
    if(!Number.isFinite(duration)||duration<.24)throw Error("Could not determine a usable video duration.");
    const times:number[]=[],energies:number[]=[],motion:number[]=[];
    let previous:Uint8Array|undefined,previousRms=0;
    const pixels=64*36;
    for(let start=0;start<duration;start+=30){
      status("Analyzing in this tab · "+Math.round(100*start/duration)+"%");
      const args=["-ss",String(start),"-i",input,"-t","30","-map","0:v:0","-vf","fps=4,scale=64:36","-pix_fmt","gray","-f","rawvideo","frame.raw"];
      if(audio)args.push("-t","30","-map","0:a:0","-ac","1","-ar","16000","-f","s16le","audio.raw");
      await run(ff,args);
      const frames=await bytes(ff,"frame.raw"), pcm=audio?new Int16Array((await bytes(ff,"audio.raw")).buffer):new Int16Array();
      for(let j=0;j<Math.floor(frames.length/pixels);j++){
        const frame=frames.subarray(j*pixels,(j+1)*pixels);
        let delta=0,power=0;
        if(previous)for(let k=0;k<pixels;k++)delta+=Math.abs(frame[k]-previous[k])*(k<pixels/4?1.5:1);
        previous=frame;
        const block=pcm.subarray(j*4000,(j+1)*4000);
        for(const value of block)power+=(value/32768)**2;
        const rms=Math.sqrt(power/Math.max(1,block.length));
        times.push(start+j/4);motion.push(delta/pixels);energies.push(rms+Math.max(0,rms-previousRms));previousRms=rms;
      }
    }
    if(!times.length)throw Error("No decodable video frames.");
    const a=normalize(energies),v=normalize(motion);
    const signals=times.map((time,i)=>({time,audio:a[i],visual:v[i],score:Math.round(100*(audio?.55*Math.max(a[i],v[i])+.45*Math.min(a[i],v[i]):v[i]))}));
    const match:Match={id:crypto.randomUUID(),name:file.name,duration,audio,signals,clips:sequence(signals,duration),aspect:"16:9",persona:personas[0]};
    return match;
  });
}

async function overlay(w:number,h:number,clip:Clip,line:string){
  const canvas=document.createElement("canvas");canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext("2d")!;
  ctx.font="bold 20px sans-serif";ctx.fillStyle="#17221c";ctx.fillRect(14,14,240,36);
  ctx.fillStyle="#cefc89";ctx.fillText(clip.act.toUpperCase()+"  /  "+clip.score+" PTS",24,39);
  ctx.textAlign="center";ctx.font="bold 24px sans-serif";ctx.strokeStyle="#17191c";ctx.fillStyle="white";ctx.lineWidth=4;
  const rows:string[]=[];
  for(const word of line.split(" ")){
    const last=rows.length-1,joined=(rows[last]||"")+" "+word;
    if(last>=0&&ctx.measureText(joined).width<w-50)rows[last]=joined;else rows.push(word);
  }
  rows.forEach((row,i)=>{const y=h-34-(rows.length-i-1)*29;ctx.strokeText(row,w/2,y);ctx.fillText(row,w/2,y)});
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("Could not draw captions.")),"image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}

export function render(file:File,match:Match,clips:Clip[],signal:AbortSignal,status:Status){
  return withSource(file,signal,async ff=>{
    if(!clips.length)throw Error("Select a clip to export.");
    const vertical=match.aspect==="9:16",[w,h]=vertical?[540,960]:[960,540];
    const persona=personas.indexOf(match.persona);
    const parts:string[]=[];
    for(const [index,clip] of clips.entries()){
      const label="Rendering clip "+(index+1)+" of "+clips.length;
      status("Preparing commentary · clip "+(index+1)+" of "+clips.length);
      const duration=clip.end-clip.start;
      const line=lines[persona][acts.indexOf(clip.act)].split(" ").slice(0,Math.floor(duration*2.1)).join(" ");
      let tempo=1;
      let voiceInput=["-f","lavfi","-i","anullsrc=r=44100:cl=mono"];
      if(line){
        try{
          const voice=await synthesize({
            arguments:["-s",persona===0?"175":"155","-p",persona===2?"40":"52","-v","en-us","-w","/voice.wav",line],
            locateFile:()=>new URL(speechWasm,location.href).href,
          });
          const speech=voice.FS.readFile("/voice.wav");
          const header=new DataView(speech.buffer,speech.byteOffset,speech.byteLength);
          tempo=Math.max(1,Math.max(0,speech.length-44)/header.getUint32(28,true)/(duration*.96));
          await ff.writeFile("voice.wav",speech);
          voiceInput=["-i","voice.wav"];
        }catch(error){throw new Error("Could not generate local commentary. "+String(error))}
      }
      await ff.writeFile("caption.png",await overlay(w,h,clip,line));
      const video=vertical?`[0:v]split[b][f];[b]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=16[bg];[f]scale=${w}:${h}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`:`[0:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2`;
      const game=match.audio?"[0:a]aresample=44100":"anullsrc=r=44100:cl=stereo";
      const filters=video+`,setsar=1,fps=24,zoompan=z='1+0.035*max(0,1-abs(on/24-${(clip.peak-clip.start).toFixed(3)})/0.4)':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=${w}x${h}:fps=24[base];[base][1:v]overlay,fade=t=out:st=${Math.max(0,duration-.1)}:d=0.1,format=yuv420p[v];`+
        `${game},apad,atrim=duration=${duration}[g];[2:a]atempo=${tempo},aresample=44100,apad,atrim=duration=${duration},asplit[key][voice];[g][key]sidechaincompress=threshold=0.02:ratio=8[duck];[duck][voice]amix=normalize=0,alimiter=limit=0.95[a]`;
      const name="clip"+index+".mp4";
      let percent=0;
      const progress=({time}:{time:number})=>{
        const next=Math.min(99,Math.floor(time/1e6/duration*100));
        if(next>percent){percent=next;status(label+" · "+percent+"%")}
      };
      status(label);
      ff.on("progress",progress);
      try{
        await run(ff,["-ss",String(clip.start),"-t",String(duration),"-i",input,"-i","caption.png",...voiceInput,"-filter_complex",filters,"-map","[v]","-map","[a]","-t",String(duration),"-c:v","libx264","-threads","1","-preset","ultrafast","-crf","23","-c:a","aac","-ac","2",name]);
      }finally{ff.off("progress",progress)}
      parts.push("file '"+name+"'");
    }
    status("Assembling the MP4…");
    await ff.writeFile("clips.txt",parts.join("\n"));
    await run(ff,["-f","concat","-safe","1","-i","clips.txt","-c","copy","-movflags","+faststart","reel.mp4"]);
    return new Blob([new Uint8Array(await bytes(ff,"reel.mp4"))],{type:"video/mp4"});
  });
}
