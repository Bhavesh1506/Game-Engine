import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { preview } from "vite";

const root=fileURLToPath(new URL("../",import.meta.url));
const fixtureDir=await mkdtemp(path.join(tmpdir(),"apex-test-"));
const server=await preview({root,configFile:false,preview:{host:"127.0.0.1",port:0}});
const origin="http://127.0.0.1:"+server.httpServer.address().port;
let browser;
try{
  browser=await chromium.launch({
    channel:process.env.CHROME_CHANNEL||"chrome",
    args:["--auto-select-desktop-capture-source=Entire screen","--use-fake-ui-for-media-stream","--use-fake-device-for-media-stream"],
  });
  const page=await browser.newPage();
  const unexpected=[];
  const context=page.context();
  context.on("request",r=>{
    if(r.url().startsWith("http")&&(!r.url().startsWith(origin+"/")||r.method()!=="GET"||new URL(r.url()).pathname.startsWith("/api/")))unexpected.push(r.url());
  });
  async function ready(locator){
    await Promise.race([
      locator.waitFor({timeout:180000}),
      page.getByRole("alert").waitFor({timeout:180000}).then(async()=>{throw Error(await page.getByRole("alert").innerText())})
    ]);
  }
  await page.goto(origin);
  await page.locator("input[type=file]").setInputFiles(path.join(root,"src/neon-circuit.mp4"));
  await ready(page.getByRole("heading",{name:"neon-circuit.mp4"}));
  assert.equal(await page.locator(".beat").count(),4);
  await page.getByRole("button",{name:"9:16",exact:true}).click();
  await page.getByRole("button",{name:"Export clip",exact:true}).click();
  await ready(page.getByRole("link",{name:/Download MP4/}));
  await page.waitForFunction(()=>document.querySelector("video")?.videoHeight===960);
  assert.equal(await page.locator("video").evaluate(v=>v.videoWidth),540);
  // Starting with silent gameplay isolates the voice from the original soundtrack.
  const fixture=path.join(fixtureDir,"silent-50s.mp4");
  const python=process.env.TEST_PYTHON||path.join(root,"..",".venv",process.platform==="win32"?"Scripts/python.exe":"bin/python");
  execFileSync(python,["-c",
    "import sys; from studio.media import ff; ff('-i', sys.argv[1], '-an', '-vf', 'tpad=stop_mode=clone:stop_duration=5', '-t', 50, '-c:v', 'libx264', '-preset', 'ultrafast', sys.argv[2])",
    path.join(root,"src/neon-circuit.mp4"),fixture],{cwd:path.join(root,"..")});
  await page.locator("input[type=file]").setInputFiles(fixture);
  await ready(page.getByRole("heading",{name:"silent-50s.mp4"}));
  await page.waitForFunction(()=>document.querySelector("video")?.duration>=49.9);
  await page.locator("video").evaluate(async video=>{
    video.muted=true;
    video.currentTime=20;
    await video.play();
  });
  await page.waitForFunction(()=>document.querySelector("video")?.currentTime>20.5);
  await page.locator("video").evaluate(video=>{video.pause();video.muted=false});
  const exportArea=page.locator("footer");
  await exportArea.getByRole("button",{name:/Export reel/}).click();
  await ready(exportArea.getByRole("status"));
  const downloadLink=exportArea.getByRole("link",{name:/Download MP4/});
  await ready(downloadLink);
  assert.equal(await downloadLink.getAttribute("download"),"apex-cut-reel.mp4");
  await page.waitForFunction(()=>document.querySelector("video")?.videoWidth===960);
  const narration=await downloadLink.evaluate(async link=>{
    const context=new AudioContext();
    try{
      const audio=await context.decodeAudioData(await (await fetch(link.href)).arrayBuffer());
      const samples=audio.getChannelData(0);
      // Speech should be present throughout a multi-clip reel and at a usable level.
      const voiced=[];
      for(let start=0;start<samples.length;start+=audio.sampleRate){
        const block=samples.subarray(start,start+audio.sampleRate);
        const rms=Math.sqrt(block.reduce((sum,sample)=>sum+sample*sample,0)/block.length);
        if(rms>.015)voiced.push(start/audio.sampleRate);
      }
      return {duration:audio.duration,voiced};
    }finally{await context.close()}
  });
  assert.ok(narration.duration>15&&narration.duration<50,JSON.stringify(narration));
  assert.ok(narration.voiced.length>=5&&narration.voiced.at(-1)>10,JSON.stringify(narration));
  await page.getByRole("button",{name:"Clear session"}).click();
  assert.equal(await page.locator(".beat").count(),0);
  await page.getByRole("button",{name:"Record session"}).click();
  await ready(page.getByRole("button",{name:"Stop recording"}));
  await new Promise(resolve=>setTimeout(resolve,2200));
  await page.getByRole("button",{name:"Stop recording"}).click();
  await ready(page.getByRole("heading",{name:/Session capture/}));
  await page.getByRole("button",{name:"Export reel"}).click();
  await ready(page.getByRole("link",{name:/Download MP4/}));
  await page.reload();
  await page.getByRole("heading",{name:"Replay studio"}).waitFor();
  assert.equal(await page.locator(".beat").count(),0);
  assert.deepEqual(await page.evaluate(async()=>[localStorage.length,sessionStorage.length,(await indexedDB.databases()).length,(await caches.keys()).length]),[0,0,0,0]);
  assert.deepEqual(unexpected,[]);
  console.log("50-second playback, narrated multi-clip export, private capture, both export shapes, reset and request checks passed.");
}finally{
  await browser?.close();
  await new Promise(resolve=>server.httpServer.close(resolve));
  await rm(fixtureDir,{recursive:true,force:true});
}
