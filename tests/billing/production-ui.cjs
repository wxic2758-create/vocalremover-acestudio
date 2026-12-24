// Fresh, unauthenticated QA contexts. No form submit, external navigation,
// saved login, uploaded media or purchase. In rehearsal only, simulate plans
// locally over the already published (checkout closed) static package.
const {chromium,webkit,devices}=require("playwright");
const fs=require("node:fs"),assert=require("node:assert/strict");
const [mode,kind,version]=process.argv.slice(2);
assert(["rehearsal","live"].includes(mode)&&["desktop","mobile"].includes(kind));
const target="https://trackvocal.com",mobile=kind==="mobile";
const evidence=".cache/live-checks/"+mode+"-"+kind;
fs.mkdirSync(".cache/live-checks",{recursive:true});
function sample(name="Private-demo.wav",seconds=2.4) {
  const n=Math.round(seconds*44100),size=n*4,buffer=Buffer.alloc(size+44);
  buffer.write("RIFF");buffer.writeUInt32LE(size+36,4);buffer.write("WAVEfmt ",8);
  buffer.writeUInt32LE(16,16);buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(2,22);buffer.writeUInt32LE(44100,24);
  buffer.writeUInt32LE(176400,28);buffer.writeUInt16LE(4,32);buffer.writeUInt16LE(16,34);
  buffer.write("data",36);buffer.writeUInt32LE(size,40);
  for(let i=0;i<n;i++){
    const t=i/44100;
    const voice=9000*Math.sin(2*Math.PI*(190+8*Math.sin(t*4))*t)*Math.sin(8*t);
    const backing=4200*Math.sin(2*Math.PI*110*t)+3000*Math.sin(2*Math.PI*440*t);
    buffer.writeInt16LE(Math.round(voice+backing),44+4*i);buffer.writeInt16LE(Math.round(voice+backing*.8),46+4*i);
  }
  return {name,mimeType:"audio/wav",buffer};
}

let step="launch";
(async()=>{
  const browser=await (mobile?webkit:chromium).launch({headless:true});
  try{
    const ctx=await browser.newContext(mobile?devices["iPhone 13"]:{viewport:{width:1440,height:1000}});
    ctx.setDefaultTimeout(22000);
    let posted=0,errors=0;
    await ctx.route("**/*",route=>{
      const request=route.request(),url=new URL(request.url());
      if(!["http:","https:"].includes(url.protocol))return route.continue();
      if(request.method()!=="GET"||request.postData()||/private-demo/i.test(request.url())){posted++;return route.abort();}
      if(url.origin!==target||url.pathname.startsWith("/api/auth/google")||url.pathname.startsWith("/api/billing"))return route.abort();
      if(mode==="rehearsal"&&url.pathname==="/api/plans")
        return route.fulfill({json:{meter:true,enforce:false,checkout:true,grant:null}});
      return route.continue();
    });
    const page=await ctx.newPage();
    page.on("pageerror",()=>errors++);
    async function visit(path){
      const r=await page.goto(target+path,{waitUntil:"domcontentloaded",timeout:60000});
      assert(r.ok()&&r.headers()["x-shipsite-worker-version"]===version);
    }
    const prices=()=>page.locator(".plan-price").allTextContents();
    const width=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    step="pricing";
    await visit("/pricing/");
    await page.getByRole("link",{name:/Get Pro/}).waitFor();
    assert.equal(await page.getByText("Not on sale",{exact:true}).count(),0);
    assert.equal(await page.getByText(/No daily cap/).count(),1);
    const proLink=page.locator('.tv-plans a[data-count-buy="yearly"]');
    const passLink=page.locator('.tv-plans a[data-count-buy="pass"]');
    assert.equal(await proLink.getAttribute("href"),"/api/auth/google/start?returnTo=%2Fpricing%2F%3Fautocheckout%3Dyearly");
    assert.equal(await passLink.getAttribute("href"),"/api/auth/google/start?returnTo=%2Fpricing%2F%3Fautocheckout%3Dpass");
    assert((await prices())[1].includes("$4.99")&&(await prices())[2].includes("$8.33"));
    await width();
    await page.locator(".tv-plans").screenshot({path:evidence+"-annual.png"});
    await page.getByRole("button",{name:"Monthly",exact:true}).click();
    assert((await prices())[2].includes("$9.99"));
    assert.equal(await page.locator('.tv-plans a[data-count-buy="monthly"]').getAttribute("href"),"/api/auth/google/start?returnTo=%2Fpricing%2F%3Fautocheckout%3Dmonthly");
    await width();
    await page.locator(".tv-plans").screenshot({path:evidence+"-monthly.png"});
    console.log(mode,kind,"pricing, 3 amounts, 2 autocheckout links, no cap, responsive OK");
    step="fourth standard split";
    await visit("/#tool");
    await page.getByText(/Free Standard splits/).first().waitFor();
      await page.evaluate(()=>new Promise((resolve,reject)=>{
        const open=indexedDB.open("trackvocal-standard-v1",1);
        open.onsuccess=()=>{
          const db=open.result,tx=db.transaction("usage","readwrite");
          tx.objectStore("usage").put([1,2,3].map(()=>({job:crypto.randomUUID(),done:Date.now(),until:Date.now()+86400000})),"tasks");
          tx.oncomplete=()=>{db.close();resolve();};tx.onerror=reject;
        };
      }));

    await page.reload({waitUntil:"domcontentloaded",timeout:60000});
    await page.getByText(/Free Standard splits/).first().waitFor();
    await page.locator("#song-input").setInputFiles(sample());
    const standard=page.getByRole("button",{name:"Separate tracks",exact:true});
    await standard.waitFor();assert(await standard.isEnabled());
    await page.getByText("High quality",{exact:true}).click();
    await page.getByText(/Full-song high quality needs a plan/).first().waitFor();
    await page.getByText(/Requires a pass or Pro/).first().waitFor();
    assert.equal(await standard.count(),0);
    await page.getByRole("button",{name:"Use Standard",exact:true}).click();
    assert(await standard.isEnabled());
    await width();
    if(mode==="live"&&!mobile){
      step="real Standard inference";
      await standard.click();
      const mix=page.locator(".studio-mixer").first();
      await mix.waitFor({timeout:210000});
      assert(await page.locator('a[download][href^="blob:"]').count()>=2);
      await mix.screenshot({path:evidence+"-fourth.png"});
      console.log("Confirmed actual fourth Standard split and local WAV outputs");
    }
    assert(!posted&&!errors);
    console.log(mode,kind,"fourth Standard enabled, HQ requires plan, no uploads or payment submissions");
  }finally{await browser.close();}
})().catch(e=>{console.error("Stopped at",step,e.name,String(e.message).split("\n")[0].replace(/https?:[^ ]+/g,"[page]").slice(0,120));process.exitCode=1;});
