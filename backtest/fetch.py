import json,urllib.request,time
S={'NVDA':'NVDA','TSLA':'TSLA','AAPL':'AAPL','MSFT':'MSFT','AMZN':'AMZN','GOOGL':'GOOGL','META':'META','AVGO':'AVGO','AMD':'AMD','XYZ100':'^NDX','SP500':'^GSPC'}
def post(b):
  r=urllib.request.Request('https://api.hyperliquid.xyz/info',data=json.dumps(b).encode(),headers={'content-type':'application/json'})
  return json.load(urllib.request.urlopen(r,timeout=60))
def yget(t):
  r=urllib.request.Request(f'https://query1.finance.yahoo.com/v8/finance/chart/{t}?interval=1d&range=2y',headers={'User-Agent':'Mozilla/5.0'})
  return json.load(urllib.request.urlopen(r,timeout=60))
for h,y in S.items():
  out={};end=int(time.time()*1000)
  for k in range(6):
    try: d=post({"type":"candleSnapshot","req":{"coin":"xyz:"+h,"interval":"1h","startTime":end-5000*3600*1000,"endTime":end}})
    except Exception as e: print(h,'err',e);d=[]
    if not d:break
    for c in d: out[c['t']]=float(c['c'])
    end=min(c['t'] for c in d)-1;time.sleep(0.5)
  json.dump(sorted(out.items()),open(f'hl_{h}.json','w'))
  j=yget(y);r=j['chart']['result'][0];q=r['indicators']['quote'][0]
  json.dump(list(zip(r['timestamp'],q['open'],q['close'])),open(f'y_{h}.json','w'))
  print(h,'HL hours',len(out),'first',time.strftime('%Y-%m-%d',time.gmtime(min(out)/1000)) if out else None,'yahoo days',len(r['timestamp']))
