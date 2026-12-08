// The site's own visual recipe, written by the design stage and owned by the
// site's engineer from then on. PageRenderer links it in every page's <head>;
// the platform ships no stylesheet of its own, so the site's look is this
// recipe and the styles its engineer writes. Rules that fetch, execute or
// cover the page are not allowed in it.
export const recipeStyles: string = ":root{--background:#F5C34D;--surface:#FFFEFA;--text:#24251F;--accent:#184D43;--secondary:#D6E6DC}body{margin:0;background:var(--background);color:var(--text);font:18px/1.55 'Public Sans',sans-serif}h1,h2,h3{font-family:'Barlow Condensed',sans-serif;line-height:1.04;text-wrap:balance}p,li{max-width:72ch;text-wrap:pretty}button{min-height:44px;padding:10px 20px;border-radius:6px}button:focus-visible,a:focus-visible{outline:3px solid var(--accent);outline-offset:3px}";
