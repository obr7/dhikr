import * as m from "./pk/quran-meta/package/dist/hafs.js";
console.log(Object.keys(m).join(" ").slice(0,1500));
import {writeFileSync} from "node:fs";
const L=m.HafsLists||m.default||m;
const out={}; for(const k of Object.keys(L)) if(/List$/.test(k)) out[k]=L[k];
writeFileSync("meta.json",JSON.stringify(out)); console.log(Object.keys(out).map(k=>k+":"+out[k].length+":"+JSON.stringify(out[k].slice(0,4))).join("\n"));
