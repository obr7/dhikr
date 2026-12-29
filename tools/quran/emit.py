# Builds data/quran.json for the app. Run after build.py reports ERRORS 0.
import json,pickle,re,collections
L=pickle.load(open("lines.pkl","rb"))
P={p:json.load(open(f"api/{p}.json"))["verses"] for p in range(1,605)}
ch=json.load(open("chapters.json"))["chapters"]
start={}; juz={}; 
for p in P:
  for v in P[p]:
    s,a=map(int,v["verse_key"].split(":"))
    if a==1: start[s]=p
    juz.setdefault(v["juz_number"],(p,v["verse_key"]))
pages=[]; carry=[]; notes=[]
for p,(lines,wid) in enumerate(L,1):
  mx=max(wid.values()); n=8 if p<3 else 15
  rows=[None]*(n+1)
  for ln,ws in lines.items():
    segs=[]
    for k,g in ws:
      if segs and segs[-1][0]==k: segs[-1][1]+=g
      else: segs.append([k,g])
    r={"a":segs}
    if wid[ln]<mx*0.93: r["c"]=1          # short line: centred, not stretched
    rows[ln]=r
  # surah headers and basmalas fill the empty lines just before ayah 1
  for ln,ws in sorted(lines.items()):
    k=ws[0][0]; s,a=map(int,k.split(":"))
    first= a==1 and next(l for l in sorted(lines) if any(x[0]==k for x in lines[l]))==ln
    if first:
      need=[{"s":s}] if s in(1,9) else [{"s":s},{"b":1}]
      l=ln-1
      while need and l>=1 and rows[l] is None: rows[l]=need.pop(); l-=1
      if need: carry.append((p,s,need))
  pages.append(rows[1:]); 
for p,s,need in carry:
  prev=pages[p-2]; 
  free=[i for i,r in enumerate(prev) if r is None]
  notes.append((p,s,need,free))
  for i,r in zip(free[-len(need):],need): prev[i]=r
empty=[(p+1,[i+1 for i,r in enumerate(pg) if r is None]) for p,pg in enumerate(pages) if any(r is None for r in pg)]
print("headers moved to previous page:",notes); print("still-empty lines:",empty)
hd=[r["s"] for pg in pages for r in pg if r and "s" in r]; bs=sum(1 for pg in pages for r in pg if r and "b" in r)
print("headers",hd==list(range(1,115)),"basmalas",bs)
FIX={"سبإ": "سبأ", "النبإ": "النبأ", "ابراهيم": "إبراهيم", "الانسان": "الإنسان", "الإنفطار": "الانفطار", "الإنشقاق": "الانشقاق"} # spelling of names
surahs=[{"n":c["id"],"name":FIX.get(c["name_arabic"],c["name_arabic"]),"ayahs":c["verses_count"],"page":start[c["id"]],"makki":c["revelation_place"]=="makkah"} for c in ch]
# independent check (quran-meta)
meta=json.load(open("meta.json")); ids={}; i=0
for c in ch:
  for a in range(1,c["verses_count"]+1): i+=1; ids[f'{c["id"]}:{a}']=i
mine=[ids[P[p][0]["verse_key"]] for p in P]
ref=[x for x in meta["PageList"]]; ref=[x for x in ref if isinstance(x,int) and x>0][:604] if isinstance(ref[1],int) else ref
print("first ayah of each page equals quran-meta:",mine==ref, [(j+1,a,b) for j,(a,b) in enumerate(zip(mine,ref)) if a!=b][:5])
jr=[x for x in meta["JuzList"] if isinstance(x,int) and x>0][:30]; print("juz equals quran-meta:",[ids[juz[j][1]] for j in range(1,31)]==jr)
em=[round(max(w.values()),3) for _,w in L]
data={"v":1,"pages":[{"w":em[i],"l":pages[i]} for i in range(604)],"surahs":surahs,"juz":[juz[j][0] for j in range(1,31)],"juzAyah":[juz[j][1] for j in range(1,31)]}
o=json.dumps(data,ensure_ascii=False,separators=(",",":")); open("quran.json","w").write(o); print(len(o.encode())/1e3,"KB", "juz pages",data["juz"])
