import json, re, sys, unicodedata
from fontTools.ttLib import TTFont
P=[json.load(open(f"api/{p}.json"))["verses"] for p in range(1,605)]
ch={c["id"]:c for c in json.load(open("chapters.json"))["chapters"]}
err=[]
# ---- 1. every ayah exactly once, in order
keys=[v["verse_key"] for pg in P for v in pg]
want=[f"{s}:{a}" for s in range(1,115) for a in range(1,ch[s]["verses_count"]+1)]
print("ayahs",len(keys),"unique",len(set(keys)))
if keys!=want:
    err.append("ayah order"); print([ (a,b) for a,b in zip(keys,want) if a!=b][:3])
# ---- 2. words text vs Tanzil (independent file), letters only
tz={}
for l in open("tanzil.txt",encoding="utf-8"):
    m=re.match(r"(\d+)\|(\d+)\|(.+)",l.strip())
    if m: tz[f"{m[1]}:{m[2]}"]=m[3]
def full(t):   # keep all letters and harakat, drop pause marks / spacing / tatweel
    t=unicodedata.normalize("NFC",t)
    return re.sub(r"[\s\u0640\u06D6-\u06DB\u06DE\u06E9\ufeff\u200a-\u200f]","",t)
def letters(t): return "".join(c for c in full(t) if unicodedata.category(c)=="Lo")
BSM=tz["1:1"]
dl=df=0; ex=[]
for pg in P:
  for v in pg:
    k=v["verse_key"]; t=tz[k]; s,a=map(int,k.split(":"))
    if a==1 and s not in(1,9) and letters(t).startswith(letters(BSM)): 
        t=" ".join(t.split(" ")[4:])
    w="".join(x["text_uthmani"] for x in v["words"] if x["char_type_name"]=="word")
    if letters(w)!=letters(t): dl+=1; ex.append((k,letters(w),letters(t)))
    if full(w)!=full(t): df+=1
print("letter differences vs Tanzil:",dl,"| with harakat encoding:",df); print(ex[:6])
# ---- 3. glyph codes: each page uses its own font's glyphs, none missing, strictly increasing
out=[]; gaps=0
# words of an ayah that spills to the next page
bypage={p:[] for p in range(1,605)}
for pno,pg in enumerate(P,1):
  for v in pg:
    pos=[w["position"] for w in v["words"]]
    if pos!=list(range(1,len(pos)+1)): err.append("positions "+v["verse_key"])
    if [w["char_type_name"] for w in v["words"]][-1]!="end": err.append("no end "+v["verse_key"])
    for w in v["words"]: bypage[pno].append((v["verse_key"],w))
for p in range(1,605):
    f=TTFont(f"v1/p{p}.woff2"); cm=f.getBestCmap(); hm=f["hmtx"]; em=f["head"].unitsPerEm
    codes="".join(w["code_v1"].replace(" ","") for _,w in bypage[p])
    cps=[ord(c) for c in codes]
    miss=[hex(c) for c in cps if c not in cm]
    if miss: err.append(f"page {p} glyphs missing {miss[:3]}")
    inc=all(b>a for a,b in zip(cps,cps[1:]))
    if not inc or len(set(cps))!=len(cps): err.append(f"page {p} not increasing {[(hex(a),hex(b)) for a,b in zip(cps,cps[1:]) if b<=a][:3]}")
    lines={}
    for k,w in bypage[p]: lines.setdefault(w["line_number"],[]).append((k,w["code_v1"].replace(" ","")))
    wid={n:sum(hm[cm[ord(c)]][0] for _,g in ws for c in g if ord(c) in cm)/em for n,ws in lines.items()}
    out.append((lines,wid))
print("max line numbers", sorted({max(l) for l,_ in out}), "pages w/o 15 lines:",[p+1 for p,(l,_) in enumerate(out) if len(l)!=15][:20])
for p in(1,2,3,23,50,604): print(p,{n:round(w,2) for n,w in out[p-1][1].items()})
print("ERRORS",len(err),err[:15])
import pickle; pickle.dump(out,open("lines.pkl","wb"))
