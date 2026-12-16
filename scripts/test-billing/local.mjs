import { constants, closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync,
  writeFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { idIs, skus } from "../../backend/billing/pancake.mjs";

export const digest = buf => createHash("sha256").update(buf).digest("hex");
export const folder = join(homedir(),".config","trackvocal","waffo-test");
export function requireOk(value, reason="Configuration rejected") {
  if (!value) throw Error(reason);
}
export function ownedFile(name, root=folder) {
  const s=lstatSync(root);
  requireOk(s.isDirectory() && s.uid===process.getuid() && (s.mode&0o777)===0o700 &&
    realpathSync(root)===root && /^[a-z0-9.-]+$/.test(name) && !name.startsWith("."));
  const fd=openSync(join(root,name),constants.O_NOFOLLOW|constants.O_RDONLY|constants.O_NONBLOCK);
  try {
    const stat=fstatSync(fd);
    requireOk(stat.isFile() && stat.nlink===1 && stat.size<4096 && stat.uid===process.getuid() &&
      (stat.mode&0o777)===0o600);
    return readFileSync(fd,"utf8");
  } finally {closeSync(fd);}
}
export function privateTarget(root=folder) {
  const raw=ownedFile("ids.json",root);
  requireOk(digest(raw)===ownedFile("ids.sha256",root));
  const ids=JSON.parse(raw);
  const merchant=ids.TV_WAFFO_MERCHANT,store=ids.TV_WAFFO_STORE;
  const products=Object.fromEntries(skus.map(sku=>[sku,ids["TV_WAFFO_"+sku.toUpperCase()]]));
  requireOk(Object.keys(ids).length===5 && idIs(merchant,"MER") && idIs(store,"STO") &&
    Object.values(products).every(id=>idIs(id,"PROD")) && new Set(Object.values(products)).size===3);
  return {mode:"test",merchant,store,products};
}
export function saveDeployment(value) {
  const tmp=join(folder,randomUUID());
  writeFileSync(tmp,JSON.stringify(value),{flag:"wx",mode:0o600});
  renameSync(tmp,join(folder,"receiver.json"));
}
export function checkPackage(buffer, target) {
  for(const value of [target.merchant,target.store,...Object.values(target.products)])
    requireOk(!buffer.includes(value),"Private identifier in output");
}
