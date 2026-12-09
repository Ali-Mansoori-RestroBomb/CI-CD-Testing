"""50-query end-to-end engine certification — diverse real Indian phrasing in
CORE Mumbai areas (thick catalog), so it tests the ENGINE not catalog gaps.
Pass = returned a pick (not no_match); area-pass = pick in the asked area."""
import json, time, os, urllib.request
from concurrent.futures import ThreadPoolExecutor
BASE="http://127.0.0.1:8080/finder/recommend"
B=(19.0596,72.8295); A=(19.1136,72.8697); C=(18.9067,72.8147); P=(19.1176,72.9060); D=(19.0178,72.8478)
Q=[
 ("cozy date night spot in bandra","genz","bandra",None),
 ("aesthetic cafe for the gram in bandra west","genz","bandra",None),
 ("chill hangout with friends in andheri","genz","andheri",None),
 ("broke college student food under 200 in dadar","genz","dadar",None),
 ("best place to vibe with bae in lower parel","genz","parel",None),
 ("kuch acha sa cafe khar mein","hinglish","khar",None),
 ("andheri mein koi acha biryani spot batao","hinglish","andheri",None),
 ("ghatkopar ke paas jain food kahan milega","hinglish","ghatkopar",None),
 ("date night ke liye romantic jagah bandra mein","hinglish","bandra",None),
 ("office colleagues ke saath drinks lower parel mein","hinglish","parel",None),
 ("family ke saath veg dinner matunga mein","hinglish","matunga",None),
 ("romantic candlelight dinner anniversary in colaba","couple","colaba",None),
 ("quiet intimate restaurant for proposal in worli","couple","worli",None),
 ("casual dinner date under 1500 in khar","couple","khar",None),
 ("family dinner pure veg in matunga","family","matunga",None),
 ("south indian breakfast for family in matunga","family","matunga",None),
 ("good place for parents no alcohol in vile parle","family","parle",None),
 ("jain food restaurant in ghatkopar","family","ghatkopar",None),
 ("office lunch quick affordable in bkc","pro","bkc",None),
 ("business dinner client meeting upscale in bandra kurla complex","pro","bandra",None),
 ("after work drinks with colleagues in lower parel","pro","parel",None),
 ("best biryani in mohammed ali road","food","mohammed",None),
 ("authentic malvani seafood in dadar","food","dadar",None),
 ("best dosa in matunga","food","matunga",None),
 ("best butter chicken in bandra","food","bandra",None),
 ("kolhapuri mutton in lower parel","food","parel",None),
 ("best kebabs and rolls in bandra","food","bandra",None),
 ("chinese food in colaba","food","colaba",None),
 ("best pav bhaji in juhu","food","juhu",None),
 ("parsi food in fort","food","fort",None),
 ("best cocktail bar in bandra","bar","bandra",None),
 ("rooftop bar with city view in worli","bar","worli",None),
 ("craft beer brewery in andheri","bar","andheri",None),
 ("pub with dj and dance floor in lower parel","bar","parel",None),
 ("place to watch cricket match big screen in lower parel","activity","parel",None),
 ("hookah lounge in juhu","activity","juhu",None),
 ("karaoke night bar in andheri","activity","andheri",None),
 ("birthday celebration for 10 people in andheri","occasion","andheri",None),
 ("anniversary dinner premium in colaba","occasion","colaba",None),
 ("biryani near me","nearme",None,B),
 ("good restaurants near me","nearme",None,A),
 ("coffee shop near me open now","nearme",None,C),
 ("veg dinner near me under 1000","nearme",None,P),
 ("best biryani in mumbai","citywide",None,None),
 ("best seafood restaurant in mumbai","citywide",None,None),
 ("best rooftop restaurants in bombay","citywide",None,None),
 ("vegan restaurant in bandra","diet","bandra",None),
 ("halal food in kurla","diet","kurla",None),
 ("I am looking for a good vegetarian restaurant for a family dinner in Dadar","formal","dadar",None),
 ("late night biryani at 2am in bandra","time","bandra",None),
]
def fire(it):
    i,(q,cat,area,ctx)=it
    body={"rawQuery":q,"context":({"lat":ctx[0],"lng":ctx[1]} if ctx else {})}
    r=urllib.request.Request(BASE,data=json.dumps(body).encode(),method="POST",headers={"Content-Type":"application/json","x-finder-device-id":f"smoke-{i}"})
    t=time.time()
    try:
        with urllib.request.urlopen(r,timeout=40) as resp: d=json.loads(resp.read())
        ms=(time.time()-t)*1000;p=d.get("pick") or {};conf=d.get("confidence");pa=(p.get("area") or "").lower()
        aok=(area is None) or (area in pa) if p else False
        return dict(q=q,cat=cat,conf=conf,name=p.get("name"),pa=p.get("area"),area=area,aok=aok,ms=ms)
    except Exception as e: return dict(q=q,cat=cat,conf="ERR",name=None,pa=None,area=area,aok=False,ms=(time.time()-t)*1000,err=str(e)[:40])
t0=time.time()
with ThreadPoolExecutor(max_workers=3) as ex: res=list(ex.map(fire,enumerate(Q)))
wall=time.time()-t0
picks=[r for r in res if r["conf"] not in ("no_match","ERR")]
nm=[r for r in res if r["conf"]=="no_match"];err=[r for r in res if r["conf"]=="ERR"]
an=[r for r in res if r["area"]];ah=[r for r in an if r["aok"]]
lat=sorted(r["ms"] for r in res)
print(f"\n{'='*60}\nENGINE SMOKE — {len(Q)} diverse queries (gpt-4o-mini, fallback)\n{'='*60}")
print(f"PASS (got a pick): {len(picks)}/{len(Q)} ({100*len(picks)/len(Q):.0f}%)")
print(f"no_match: {len(nm)}   errors: {len(err)}")
print(f"AREA-MATCH (area-named): {len(ah)}/{len(an)} ({100*len(ah)/len(an):.0f}%)")
print(f"latency p50={lat[len(lat)//2]:.0f}ms p95={lat[int(len(lat)*.95)]:.0f}ms")
cm={}
for r in res: cm[r["conf"]]=cm.get(r["conf"],0)+1
print("confidence:", "  ".join(f"{k}={v}" for k,v in sorted(cm.items(),key=lambda x:-x[1])))
print("\nno_match / area-miss / error queries:")
for r in res:
    if r["conf"] in("no_match","ERR"): print(f"  ✗ [{r['conf']}] {r['q']}")
    elif r["area"] and not r["aok"]: print(f"  ~ area-miss: «{r['q']}» → {r['pa']} (wanted {r['area']})")
