"""Archive Pyth Pro signed (leEcdsa) messages for every weekend: last regular-session
message before the weekend (reference) and the 09:30:00.000 Monday-open message.
Usage: python scripts/archive_pyth.py <keyfile>"""
import json,sys,os,time,urllib.request,datetime as d,zoneinfo as z
NY=z.ZoneInfo('America/New_York')
K=open(sys.argv[1]).read().strip()
FEEDS={'TSLA':1435,'QQQ':1363,'VOO':1472}
PROPS=["price","bestBidPrice","bestAskPrice","exponent","publisherCount","marketSession","feedUpdateTimestamp","confidence"]
OUT='fixtures/pyth'
def fetch(fid,ts):
  b={"timestamp":ts,"priceFeedIds":[fid],"properties":PROPS,"formats":["leEcdsa"],"channel":"fixed_rate@200ms","jsonBinaryEncoding":"hex","parsed":True}
  for k in range(4):
    try:
      r=urllib.request.Request('https://pyth-lazer.dourolabs.app/v1/price',data=json.dumps(b).encode(),headers={'Authorization':'Bearer '+K,'Content-Type':'application/json'})
      return json.load(urllib.request.urlopen(r,timeout=30))
    except urllib.error.HTTPError as e:
      if e.code==404: return None
      time.sleep(2)
    except Exception: time.sleep(2)
def us(dt): return int(dt.timestamp())*1000000
def rec(sym,kind,dt_us,j):
  f=j['parsed']['priceFeeds'][0]
  return dict(symbol=sym,feed_id=FEEDS[sym],kind=kind,timestamp_us=dt_us,channel="fixed_rate@200ms",properties=PROPS,
    parsed=f,payload_hex=j['leEcdsa']['data'])
# trading days from Yahoo (TSLA)
days=sorted({d.datetime.fromtimestamp(t,NY).date() for t,o,c in json.load(open('backtest/y_TSLA.json')) if o})
days=[x for x in days if x>=d.date(2026,1,2)]
weekends=[(a,b) for a,b in zip(days,days[1:]) if (b-a).days>=3]
index=[]
for fri,mon in weekends:
  for sym,fid in FEEDS.items():
    name=f"{sym}_{mon.isoformat()}"
    fn=f"{OUT}/{name}.json"
    if os.path.exists(fn): index.append(json.load(open(fn))['meta']);continue
    ent={}
    o=d.datetime(mon.year,mon.month,mon.day,9,30,tzinfo=NY)
    j=fetch(fid,us(o))
    if not j: print('no open',name);continue
    ent['open']=rec(sym,'open',us(o),j)
    jp=fetch(fid,us(o)-200000)
    if jp: ent['premarket']=rec(sym,'premarket',us(o)-200000,jp)
    for hh,mm in [(16,0),(13,0)]:
      c=d.datetime(fri.year,fri.month,fri.day,hh,mm,tzinfo=NY);t=us(c)-200000
      jc=fetch(fid,t)
      if jc and jc['parsed']['priceFeeds'][0].get('marketSession')=='regular':
        ent['reference']=rec(sym,'reference',t,jc);break
    if 'reference' not in ent: print('no ref',name);continue
    e=ent['reference']['parsed'];op=ent['open']['parsed']
    if 'price' not in op or 'price' not in e or op.get('marketSession')!='regular':
      print('unusable',name,op.get('marketSession'),'price' in op);json.dump(ent,open(f'{OUT}/_unusable_{name}.json','w'));continue
    ent['meta']=dict(name=name,symbol=sym,feed_id=fid,ref_date=fri.isoformat(),open_date=mon.isoformat(),
      ref_ts_us=ent['reference']['timestamp_us'],open_ts_us=ent['open']['timestamp_us'],
      ref_price=int(e['price']),open_price=int(op['price']),exponent=int(op['exponent']),
      gap_bps=round((int(op['price'])/int(e['price'])-1)*10000,1),open_session=op.get('marketSession'))
    json.dump(ent,open(fn,'w'),indent=1);index.append(ent['meta'])
    print(name,ent['meta']['gap_bps'],'bps')
json.dump(index,open(f'{OUT}/index.json','w'),indent=1)
print('archived',len(index))
