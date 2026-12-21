import json,math,random,statistics as st,datetime as d
from zoneinfo import ZoneInfo
Z=ZoneInfo('America/New_York')
S=['NVDA','TSLA','AAPL','MSFT','AMZN','GOOGL','META','AVGO','AMD','XYZ100','SP500']
EDGES=[-6,-4,-2.5,-1.5,-0.5,0.5,1.5,2.5,4,6]   # % gap buckets -> 11 outcomes
N=len(EDGES)+1
Phi=lambda x:0.5*(1+math.erf(x/math.sqrt(2)))
def dist(mu,sd):   # probability of each bucket for gap ~ Normal(mu,sd) (in %)
  cdf=[0]+[Phi((e-mu)/sd) for e in EDGES]+[1]
  p=[max(cdf[i+1]-cdf[i],1e-6) for i in range(N)]; s=sum(p); return [x/s for x in p]
def bucket(g):
  for i,e in enumerate(EDGES):
    if g<e:return i
  return N-1
def C(q,b): m=max(q);return m+b*math.log(sum(math.exp((x-m)/b) for x in q))
def prices(q,b): m=max(q);e=[math.exp((x-m)/b) for x in q];s=sum(e);return [x/s for x in e]
def q_for(p,b): return [b*math.log(x) for x in p]
def trade_to(q,target,b):
  """Buy-only trade that moves the LMSR prices from q to `target` (the contract's buy takes non-negative shares).
  Any q' = b*ln(target)+k has those prices; pick k so no bucket is sold (min(q'-q) = 0). Returns (q', cost), cost = C(q')-C(q) > 0.
  (Using q' = b*ln(target) directly, as the first version did, gives C(q') = 0, so cost and fees were wrong.)"""
  t=q_for(target,b);k=max(a-x for a,x in zip(q,t));qn=[x+k for x in t]
  return qn,C(qn,b)-C(q,b)
rows=[]
for s in S:
  y=json.load(open(f'y_{s}.json'));hl=dict((int(t)//1000,c) for t,c in json.load(open(f'hl_{s}.json')))
  days=[(d.datetime.fromtimestamp(t,Z).date(),o,c) for t,o,c in y if o and c]
  hist=[]
  for (d0,o0,c0),(d1,o1,c1) in zip(days,days[1:]):
    g=100*math.log(o1/c0)
    if (d1-d0).days>=3: hist.append((d0,d1,c0,o1,g))
  for i,(d0,d1,c0,o1,g) in enumerate(hist):
    past=[h[4] for h in hist if h[1]<d0][-60:]
    if len(past)<20:continue
    sd0=max(st.pstdev(past),0.3)
    fri=int(d.datetime(d0.year,d0.month,d0.day,15,0,tzinfo=Z).timestamp())   # HL hourly candle opening 15:00 closes 16:00
    sun=d1-d.timedelta(days=1)
    sunt=int(d.datetime(sun.year,sun.month,sun.day,19,0,tzinfo=Z).timestamp())  # close of the 19:00 candle = 20:00 ET Sunday
    if fri not in hl or sunt not in hl: continue
    sig=100*math.log(hl[sunt]/hl[fri])
    rows.append(dict(s=s,d=str(d0),g=g,sig=sig,sd0=sd0))
print('market-weekends',len(rows),'weekends',len({r['d'] for r in rows}))
# how good is the Sunday perp price at predicting the Monday open?
G=[r['g'] for r in rows];X=[r['sig'] for r in rows]
mx,my=st.mean(X),st.mean(G);beta=sum((x-mx)*(y-my) for x,y in zip(X,G))/sum((x-mx)**2 for x in X)
res=[y-beta*x for x,y in zip(X,G)]
print(f'gap |mean| {st.mean(map(abs,G)):.2f}%  Sunday-perp move |mean| {st.mean(map(abs,X)):.2f}%  slope(gap on Sunday move) {beta:.2f}  corr {st.correlation(X,G):.2f}')
print(f'direction agreement when |Sunday move|>0.5%: {sum((x>0)==(y>0) for x,y in zip(X,G) if abs(x)>0.5)}/{sum(abs(x)>0.5 for x in X)}')
# out-of-sample: fit slope/residual sd on the other half (by date)
ds=sorted({r['d'] for r in rows});half=set(ds[:len(ds)//2])
def fit(R):
  X=[r['sig'] for r in R];Y=[r['g'] for r in R];mx,my=st.mean(X),st.mean(Y)
  b=sum((x-mx)*(y-my) for x,y in zip(X,Y))/sum((x-mx)**2 for x in X);return b,st.pstdev([y-b*x for x,y in zip(X,Y)])
for r in rows:
  other=[x for x in rows if (x['d'] in half)!=(r['d'] in half)];r['beta'],r['rsd']=fit(other)
err_f=st.mean(abs(r['g']) for r in rows); err_p=st.mean(abs(r['g']-r['sig']) for r in rows); err_w=st.mean(abs(r['g']-r['beta']*r['sig']) for r in rows)
print(f'avg miss vs real Monday open: Friday close {err_f:.2f}%  Sunday perp price {err_p:.2f}%  corrected weekend estimate {err_w:.2f}%')
def sim(b=1000,fee=0.02,noise=0,perfect=False,seed=1):
  random.seed(seed);out=[]
  for r in rows:
    p0=dist(0,r['sd0']);q=q_for(p0,b);c0=C(q,b);rev=0
    # noise traders: random views, each buys toward its belief with $ budget
    for k in range(noise):
      bel=dist(random.gauss(0,r['sd0']),r['sd0'])
      q,cost=trade_to(q,prices([(1-0.15)*a+0.15*x for a,x in zip(q,q_for(bel,b))],b),b)  # partial move toward their belief
      rev+=cost*fee
    bel=[1 if i==bucket(r['g']) else 1e-4 for i in range(N)] if perfect else dist(r['beta']*r['sig'],r['rsd'])
    s=sum(bel);bel=[x/s for x in bel]
    q,cost=trade_to(q,bel,b);rev+=cost*fee
    pay=q[bucket(r['g'])]-q_for(p0,b)[bucket(r['g'])]
    total_in=C(q,b)-c0
    out.append(total_in-pay+rev)
  return out
for lab,kw in [('only an informed trader, 2% fee',dict()),('informed + 5 casual traders, 2% fee',dict(noise=5)),('perfect foresight every weekend (worst case)',dict(perfect=True))]:
  o=sim(**kw);w=sorted(o)
  print(f'{lab:46} house P&L per market (b=$1000): mean ${st.mean(o):7.0f}  worst ${w[0]:7.0f}  best ${w[-1]:6.0f}  losing weekends {sum(x<0 for x in o)}/{len(o)}  total ${sum(o):,.0f}')
print('theoretical max loss with a uniform start: $%.0f per market'%(1000*math.log(N)))
json.dump(rows,open('rows.json','w'))
