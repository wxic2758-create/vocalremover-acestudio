// The site's own visual recipe, written by the design stage and owned by the
// site's engineer from then on. PageRenderer links it in every page's <head>;
// the platform ships no stylesheet of its own, so the site's look is this
// recipe and the styles its engineer writes. Rules that fetch, execute or
// cover the page are not allowed in it.
export const recipeStyles: string = ":root{--background:#f9f8f4;--surface:#f9f8f4;--text:#17161c;--accent:#5736ee;--secondary:#dbff58}body{margin:0;background:var(--background);color:var(--text);font:16px/1.55 'DM Sans',system-ui,sans-serif}h1,h2,h3{line-height:1.08}button:focus-visible,a:focus-visible{outline:3px solid var(--accent);outline-offset:3px}";
