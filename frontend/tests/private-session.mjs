import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { preview } from "vite";

const root=fileURLToPath(new URL("../",import.meta.url));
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
  console.log("Local import, private capture, both export shapes, reset and request checks passed.");
}finally{
  await browser?.close();
  await new Promise(resolve=>server.httpServer.close(resolve));
}
