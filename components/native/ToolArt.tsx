// Two-colour spot illustrations. Shared motifs for the audio tool shelf.
export function ToolArt({kind}:{kind:string}) {
  return <svg viewBox="0 0 190 150" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true" className="tool-art">
    {kind==="acapella-extractor"?<g transform="rotate(21 100 79)">
      <path d="M98 128c1 33 47 20 43-4-2-23 41-35 50-6"/>
      <rect x="92" y="111" width="12" height="20" rx="4" fill="var(--tile)"/>
      <path d="M73 60h50l-15 60H88z" fill="#171525"/>
      <path d="m82 70 11 44" stroke="var(--tile)" strokeWidth="4"/>
      <circle cx="98" cy="46" r="32" fill="var(--tile)"/>
      <path d="M69 36h58M69 55h58M77 24h42M78 66h40M98 14v64M87 17c-7 22-6 38 0 58m22-58c6 20 5 40 0 58" strokeWidth="1.7"/>
      <rect x="62" y="40" width="72" height="10" rx="5" fill="#171525"/>
      <path d="M50 37 36 32m17 22-19 3m24 13-10 9m93-44 14-11m-12 31 16 3" strokeWidth="5"/>
    </g>:kind==="karaoke-maker"?<g transform="rotate(-11 98 80)">
      <rect x="23" y="37" width="148" height="94" rx="10" fill="#191724"/>
      <rect x="20" y="32" width="148" height="94" rx="10" fill="var(--tile)"/>
      <rect x="30" y="42" width="128" height="59" rx="6" fill="#fffdf5"/>
      <path d="M33 55h122M35 95h119" strokeWidth="3"/>
      {[66,123].map(x=><g key={x}>
        <circle cx={x} cy="75" r="15" fill="#171525"/>
        <circle cx={x} cy="75" r="8" stroke="var(--tile)" strokeWidth="6" strokeDasharray="4 4"/>
      </g>)}
      <path d="M89 74h11M51 125l7-16h72l7 16" />
      <path d="M38 115h1m110 0h1" strokeWidth="5"/>
    </g>:kind==="audio-looper"?<g transform="rotate(-21 100 78)">
      <ellipse cx="100" cy="83" rx="61" ry="60" fill="var(--tile)"/>
      <circle cx="100" cy="77" r="60" fill="#171525"/>
      {[34,41,48,54].map(r=><path key={r} stroke="var(--tile)" strokeWidth="1.5" d={"M"+(100-r)+" 77a"+r+" "+r+" 0 0 1 "+r+" -"+r+"m"+r+" "+r+"a"+r+" "+r+" 0 0 1 -"+r+" "+r}/>)}
      <circle cx="100" cy="77" r="25" fill="var(--tile)"/>
      <circle cx="100" cy="77" r="3.5" fill="#171525"/>
      <path d="M122 49c13 9 17 26 12 40l-5-6 6 8 9-5M77 105c-12-8-16-25-11-40l5 6-6-8-9 5" stroke="#fff" strokeWidth="3"/>
    </g>:kind==="vocal-pitch-correction"?<g transform="rotate(-8 98 78)">
      <rect x="26" y="28" width="138" height="94" rx="14" fill="#fffdf5"/>
      <path d="M36 52h118M36 74h118M36 96h118" stroke="#cfc9e6" strokeWidth="2.4"/>
      <path d="M38 94c18 5 26-26 44-24 18 2 24-22 42-20 12 2 20 14 28 10" stroke="#d94872" strokeWidth="3" strokeDasharray="5 5"/>
      <path d="M38 96h34V74h42V52h38" stroke="#5736ee" strokeWidth="4.6"/>
      <circle cx="72" cy="74" r="6" fill="#171525"/>
      <circle cx="114" cy="52" r="6" fill="#5736ee"/>
      <circle cx="152" cy="52" r="5" fill="#dbff58" stroke="#171525" strokeWidth="2.5"/>
    </g>:kind==="vocal-enhancer"?<g transform="rotate(8 96 76)">
      <rect x="34" y="34" width="124" height="86" rx="14" fill="#171525"/>
      <path d="M58 52v50M96 52v50M134 52v50" stroke="#fffdf5" strokeWidth="4"/>
      <circle cx="58" cy="84" r="10" fill="var(--tile)" stroke="#fffdf5" strokeWidth="3"/>
      <circle cx="96" cy="64" r="10" fill="#dbff58" stroke="#fffdf5" strokeWidth="3"/>
      <circle cx="134" cy="74" r="10" fill="#5736ee" stroke="#fffdf5" strokeWidth="3"/>
      <path d="M164 26l4 10 10 4-10 4-4 10-4-10-10-4 10-4 4-10Z" fill="#5736ee" stroke="#171525" strokeWidth="2.4"/>
    </g>:<g transform="rotate(-11 100 78)">
      <path d="M46 88V73a51 51 0 0 1 102 0v15" strokeWidth="14"/>
      <path d="M46 73a51 51 0 0 1 102 0" stroke="var(--tile)" strokeWidth="3"/>
      <rect x="40" y="70" width="27" height="59" rx="12" fill="var(--tile)"/><rect x="127" y="70" width="27" height="59" rx="12" fill="var(--tile)"/>
      <path d="M54 83v35m86-35v35M81 83v16m11-29v43m11-37v30m11-22v15" strokeWidth="6"/>
    </g>}
  </svg>;
}
