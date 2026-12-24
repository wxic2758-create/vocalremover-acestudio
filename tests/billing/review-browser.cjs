// Anonymous local-only page review. Asset and form requests cannot leave this machine.
const {chromium,webkit,devices}=require("playwright");
const assert=require("node:assert/strict"), fs=require("node:fs");
const root="docs/waffo-69/test-ready";
(async()=>{
  const checks=[];
  for (const mobile of [false,true]) {
    const browser=await (mobile?webkit:chromium).launch({headless:true});
    try {
      for (const port of [46270,46269]) {
        const host="http://127.0.0.1:"+port;
        const ctx=await browser.newContext(mobile?devices["iPhone 13"]:{viewport:{width:1440,height:990}});
        ctx.setDefaultTimeout(9000);
        const check={port,device:mobile?"WebKit-390":"Chromium-1440",pages:[],errors:0,blocked:0};
        await ctx.route("**/*",route=>{
          const req=route.request();
          if(req.method()==="GET"&&new URL(req.url()).origin===host)return route.continue();
          check.blocked++;return route.abort();
        });
        const p=await ctx.newPage();
        p.on("pageerror",()=>check.errors++);
        for(const path of ["contact","terms","privacy","pricing"]) {
          assert.equal((await p.goto(host+"/"+path+"/")).status(),200);
          await p.evaluate(()=>document.fonts.ready);
          for(const link of ["terms","privacy"])assert.ok(await p.locator('footer a[href^="/'+link+'"]').count()>0);
          const body=await p.locator("body").innerText();
          const emails=body.match(/[\w.+-]+@[\w.-]+\.\w+/g)||[];
          assert.ok(emails.every(e=>e==="hello@trackvocal.com"));
          if(path==="contact")assert.ok(await p.locator('a[href="mailto:hello@trackvocal.com"]').isVisible());
          if(path==="terms"){
            for (const phrase of ["as is","particular purpose","indirect losses","consumer rights","responsible"])assert.ok(body.includes(phrase),phrase);
            assert.ok(await p.locator("#refund").isVisible());
          }
          if(path==="privacy")assert.ok(/on your device/.test(body));
          if(path==="pricing"){
            for(const phrase of ["$4.99","$8.33","$99.90","7 days","30 high-quality","80 high-quality","No renewal","Not on sale"])
              assert.ok(body.includes(phrase),phrase);
            await p.getByRole("button",{name:"Monthly",exact:true}).click();
            await p.getByText(/\$9\.99/).first().waitFor();
            assert.ok((await p.locator("body").innerText()).includes("Billed monthly"));
            assert.equal(await p.locator('form[action*="checkout"]').count(),0);
          }
          assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth===document.documentElement.clientWidth));
          if(port===46270 && ["contact","terms"].includes(path))
            await p.locator(path==="terms"?"#disclaimer":".studio-support-form").screenshot({path:root+"/"+check.device+"-"+path+".png"});
          check.pages.push(path);
        }
        assert.ok((await p.goto(host+"/refund/")).ok());
        assert.ok(p.url().endsWith("/terms/#refund"));
        assert.equal(check.errors,0);assert.equal(check.blocked,0);
        checks.push(check);await ctx.close();
      }
    } finally {await browser.close();}
  }
  fs.writeFileSync(root+"/pages.json",JSON.stringify(checks,null,2)+"\n");
  console.log("Four local page suites passed, refund anchors and checkout state verified");
})().catch(error=>{console.error(error.message.slice(0,150),error.stack.split("\n").find(x=>x.includes(".cjs:")));process.exitCode=1;});
