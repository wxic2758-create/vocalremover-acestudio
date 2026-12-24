// CI-style test of the isolated simulator only. A new empty browser context
// aborts every HTTP request outside the local port. No user sessions.
const {chromium,webkit,devices}=require("playwright");
const fs=require("node:fs"),assert=require("node:assert/strict");
const kind=process.argv[2]||"desktop";
const host="http://127.0.0.1:"+Number(process.argv[3]||46269);
const root="docs/waffo-69";
const report={kind,steps:[],widths:{},posts:{},jobs:[],downloads:[],violations:0,errors:0};
const record=step=>{
  report.steps.push(step);
  fs.writeFileSync(root+"/checks/"+kind+".json",JSON.stringify(report,null,2)+"\n");
  console.log(step);
};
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
(async()=>{
  const mobile=kind==="mobile";
  const browser=await (mobile?webkit:chromium).launch({headless:true});
  try {
    const ctx=await browser.newContext(mobile?devices["iPhone 13"]:{viewport:{width:1440,height:990}});
    ctx.setDefaultTimeout(16000);
    await ctx.route("**/*",route=>{
      const q=route.request(), url=new URL(q.url());
      if(!/^https?:$/.test(url.protocol))return route.continue();
      const fail=()=>{report.violations++;return route.abort();};
      // First-party consent bootstrap is static. Block tracker hosts and measurement frames.
      if(url.href===host+"/analytics.js"&&q.method()==="GET"&&!q.postData())return route.continue();
      if(url.origin!==host||/private-demo|analytics|usage-frame|fingerprint/i.test(url.href))return fail();
      if(q.method()==="GET"&&!q.postData())return route.continue();
      if(q.method()!=="POST"||!["/lab/action","/api/billing/checkout","/api/billing/portal","/api/plans"].includes(url.pathname))return fail();
      if(!q.postData()||q.postData().length>400||/private-demo|audio|filename|fingerprint|blob|\.wav|data:/i.test(q.postData()))return fail();
      if(url.pathname==="/api/plans"&&Object.keys(JSON.parse(q.postData())).some(k=>!["action","job","batch","sku","bucket","cost"].includes(k)))return fail();
      report.posts[url.pathname]=(report.posts[url.pathname]||0)+1;
      return route.continue();
    });
    ctx.on("page",p=>p.on("pageerror",()=>{report.errors++;}));
    const page=await ctx.newPage();
    await page.addInitScript(()=>{
      window.jobs=[];
      const W=Worker;
      window.Worker=class extends W {
        constructor(...args){super(...args);this.addEventListener("message",({data})=>{
          if(["preview","done","error"].includes(data.stage))window.jobs.push([data.stage,data.quality||null]);
        });}
        postMessage(x,...args){window.jobs.push(["start",x.quality,x.left?.length]);return super.postMessage(x,...args);}
      };
    });
    const click=(p,name)=>p.getByRole("button",{name,exact:true}).click();
    const seen=(p,pattern)=>p.getByText(pattern).first().waitFor();
    const shot=async(p,name,selector)=>{
      await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(200);
      const widths=await p.evaluate(()=>[document.documentElement.clientWidth,document.documentElement.scrollWidth]);
      assert.equal(widths[0],widths[1]);report.widths[name]=widths;
      const path=root+"/screens/"+kind+"-"+name+".png";
      if(selector)await p.locator(selector).screenshot({path});else await p.screenshot({path,fullPage:mobile});
    };
    const download=async (target,seconds=2.4)=>{
      const [d]=await Promise.all([page.waitForEvent("download"),target.click()]);
      const data=fs.readFileSync(await d.path());
      assert.equal(data.toString("ascii",0,4),"RIFF");assert.equal(data.readUInt32LE(24),44100);
      assert.equal(data.length,Math.round(44100*seconds)*4+44);report.downloads.push(data.length);
      return data;
    };
    const link=stem=>page.getByRole("link",{name:"Download "+stem+" WAV",exact:true});
    const lab=async()=>{await page.goto(host+"/lab/");await click(page,"Start a new local account");await seen(page,"Get 7-Day Pass");};
    const pay=async label=>{
      await click(page,label);
      await seen(page,"Simulate payment");
      await click(page,"Simulate payment");
      await seen(page,/Awaiting payment confirmation/);
      await seen(page,/high-quality minutes left/);
    };
    const manage=async(p,label)=>{
      const [tab]=await Promise.all([ctx.waitForEvent("page"),click(p,"Manage billing")]);
      await click(tab,label);
      return tab;
    };
    await page.goto(host+"/pricing/?checkout=return");
    await page.evaluate(()=>localStorage.setItem("plan","yearly"));
    await page.reload({waitUntil:"networkidle"});
    assert.equal(await page.getByText("Not on sale").count(),2);
    await page.getByRole("button",{name:/Yearly/}).click();
    assert.match(await page.locator(".plan-price").last().innerText(),/8\.33/);
    await page.goto(host+"/#tool");await seen(page,/3 of 3 standard/);
    await page.locator("#song-input").setInputFiles(sample());
    await page.getByText("High quality",{exact:true}).click();
    await seen(page,/Free until plans open/);
    assert.equal(await page.getByRole("button",{name:"Separate tracks"}).isEnabled(),true);
    record("Closed mode preserved free HQ, fake return and local plan never granted access.");
    if(!mobile) {
      await page.evaluate(()=>new Promise((resolve,reject)=>{
        const open=indexedDB.open("trackvocal-standard-v1",1);
        open.onsuccess=()=>{
          const db=open.result,tx=db.transaction("usage","readwrite");
          tx.objectStore("usage").put([1,2,3].map(()=>({job:crypto.randomUUID(),done:Date.now(),until:Date.now()+86400000})),"tasks");
          tx.oncomplete=()=>{db.close();resolve();};tx.onerror=reject;
        };
      }));
      await page.reload();await seen(page,/0 of 3 standard/);
      await page.locator("#song-input").setInputFiles(sample());
      await seen(page,/keep splitting for free/);
      await click(page,"Separate tracks");
      await page.locator(".studio-mixer").waitFor({timeout:240000});
      const stem=await download(link("instrumental"));
      await page.locator(".usage-line a").click();
      await page.locator(".plan-back button").click();
      assert(stem.equals(await download(link("instrumental"))));
      await click(page,"Refine section");await click(page,"Refine selection");
      await page.getByRole("button",{name:"Apply to both tracks"}).waitFor({timeout:240000});
      await click(page,"Apply to both tracks");
      assert(!stem.equals(await download(link("instrumental"))));
      await click(page,"Undo refinement");assert(stem.equals(await download(link("instrumental"))));
      await page.locator("#song-input").setInputFiles(sample("Private-demo.wav",6.2));
      await page.getByText("High quality",{exact:true}).click();
      await page.locator(".usage-estimate strong").waitFor();await click(page,"Separate tracks");
      await page.locator(".first-five").waitFor({timeout:240000});
      await shot(page,"preview","#tool");
      await page.locator(".studio-mixer").waitFor({timeout:240000});
      await download(link("instrumental"),6.2);await download(link("vocals"),6.2);
      assert.equal(Object.keys(report.posts).length,0);
      report.jobs.push(...await page.evaluate(()=>window.jobs));
      record("Seeded three free uses. Real fourth Standard, dialog, section refinement and exact undo, HQ first five seconds and full 6.2 second WAVs.");
    }
    await lab();await shot(page,"checkout",".tv-plans");
    await pay("Get 7-Day Pass");await seen(page,/30 of 30/);await shot(page,"pass",".tv-plans");
    await page.reload();await seen(page,/30 of 30/);
    record("Pass through local SDK checkout, pending return, delayed RSA callback and refresh.");
    if(!mobile){
      const plans=await ctx.newPage();await plans.goto(host+"/pricing/");await seen(plans,/30 of 30/);
      await page.goto(host+"/#tool");await seen(page,/30 of 30/);
      await page.locator("#song-input").setInputFiles(sample());
      await page.getByText("High quality",{exact:true}).click();
      await page.locator(".usage-estimate strong").waitFor();
      await click(page,"Separate tracks");
      await page.locator(".studio-mixer").waitFor({timeout:240000});await seen(page,/29 of 30/);
      const a=await download(link("instrumental")),b=await download(link("vocals"));assert(!a.equals(b));
      await download(page.getByRole("button",{name:"Export mix WAV",exact:true}));
      await shot(page,"hq","#tool");
      report.jobs.push(...await page.evaluate(()=>window.jobs));
      const refund=await manage(plans,"Simulate refund");await seen(refund,/Access paused/);
      await page.bringToFront();await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
      await seen(page,/0 of 3 standard/);
      assert((await download(link("instrumental"))).equals(a));
      await refund.close();await plans.close();
      record("Real WASM separation charged one minute, both WAVs and mix, then same WAV after signed refund.");
    }
    await lab();await page.getByRole("button",{name:/Yearly/}).click();
    await pay("Get Pro");await seen(page,/80 of 80/);
    const cancel=await manage(page,"Cancel renewal");await seen(cancel,/ · Ends /);
    await seen(cancel,/80 of 80/);await shot(cancel,"cancelled",".tv-plans");
    const resume=await manage(cancel,"Resume renewal");await seen(resume,/ · Renews /);
    await cancel.close();await resume.close();await page.reload();await seen(page,/ · Renews /);
    record("Yearly Pro portal cancellation and reactivation preserved 80 minutes.");
    if(!mobile){
      await lab();await page.getByRole("button",{name:"Monthly",exact:true}).click();await pay("Get Pro");
      await page.goto(host+"/#tool");await seen(page,/80 of 80/);
      await page.locator("#song-input").setInputFiles([sample(),{...sample("Bad.wav"),buffer:Buffer.from("bad")},sample("Last.wav")]);
      await page.getByLabel("Quality for song 1").selectOption("high");
      await seen(page,/Waiting songs need 1 min/);
      await click(page,"Run queue");
      const rows=page.locator(".batch li");
      await rows.nth(2).getByText("Both WAVs ready").waitFor({timeout:240000});
      await seen(page,/79 of 80/);assert.equal(await rows.nth(1).getAttribute("data-state"),"failed");
      for(const i of [0,2])for(const target of await rows.nth(i).getByRole("link").all())await download(target);
      await shot(page,"queue","#tool");
      report.jobs.push(...await page.evaluate(()=>window.jobs));
      record("Monthly queue ran HQ, bad input and Standard. Four full WAVs, 79 minutes remaining.");
    }
    assert.equal(report.errors,0);
    assert.equal(report.violations,0);
    record("Local-only HTTP, allowed metadata, no uncaught page errors or overflow.");
  } finally {await browser.close();}
})().catch(e=>{console.error(e.message.slice(0,380),e.stack.split("\n").filter(x=>x.includes("browser.cjs")).at(-1));process.exitCode=1;});
