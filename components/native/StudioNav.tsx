"use client";
import {useEffect,useRef,useState} from "react";
import {Icon} from "./Icons";

import {toolLinks} from "../../lib/studio-tools";

export function StudioNav({pathname}:{pathname:string}){
  const nav=useRef<HTMLElement>(null);
  const toggle=useRef<HTMLButtonElement>(null);
  const [open,setOpen]=useState(false);
  useEffect(()=>{
    const close=(event:Event)=>{if(!nav.current?.contains(event.target as Node))setOpen(false);};
    const escape=(event:KeyboardEvent)=>{if(event.key==="Escape" && open){setOpen(false);toggle.current?.focus();}};
    document.addEventListener("pointerdown",close);
    document.addEventListener("focusin",close);
    document.addEventListener("keydown",escape);
    return ()=>{document.removeEventListener("pointerdown",close);document.removeEventListener("focusin",close);document.removeEventListener("keydown",escape);};
  },[open]);
  const activePath=pathname.endsWith("/")?pathname:`${pathname}/`;
  const items=[["/guides/","Guides"],["/pass-the-mic/","Pass the mic"],["/about/","How it works"],["/pricing/","Pricing"],["/contact/","Help"]];
  const links=items.map(([href,title])=>{
    const current=href===activePath || (href==="/guides/" && activePath.startsWith("/guides/"));
    return <a key={href} href={href} aria-current={current?"page":undefined} onClick={()=>setOpen(false)}>{title}</a>;
  });
  return <nav ref={nav} className="site-nav" aria-label="Main navigation">
    <button ref={toggle} aria-expanded={open} aria-controls="all-tools" type="button" onClick={()=>setOpen(!open)}>
      <span className="tools-label">Audio tools <Icon name="down" size={14}/></span>
      <span className="menu-label"><Icon name={open?"x":"menu"}/><span className="sr-only">Menu</span></span>
    </button>
    <div className="quick-links">{links}</div>
    <div className="all-tools" id="all-tools" hidden={!open}>
      {toolLinks.map(({path,name,summary,icon})=>
        <a href={path} key={path} aria-current={path===activePath?"page":undefined} onClick={()=>setOpen(false)}>
          <Icon name={icon}/><span><strong>{name}</strong><small>{summary}</small></span>
        </a>)}
      <div className="mobile-links">{links}</div>
    </div>
  </nav>;
}
