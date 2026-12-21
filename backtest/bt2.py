import json,math,random,statistics as st
exec(open('bt.py',encoding='utf8').read().split('rows=[]')[0])   # reuse helpers (dist, bucket, C, prices, q_for, trade_to, N)
R=json.load(open('rows.json'))
FLOOR=0.01
def prior(sd): p=dist(0,sd);p=[(1-FLOOR*N)*x+FLOOR for x in p];return p
def fit(Rs):
  X=[r['sig'] for r in Rs];Y=[r['g'] for r in Rs];mx,my=st.mean(X),st.mean(Y)
  b=sum((x-mx)*(y-my) for x,y in zip(X,Y))/sum((x-mx)**2 for x in X);return b,st.pstdev([y-b*x for x,y in zip(X,Y)])
for r in R: r['beta'],r['rsd']=fit([x for x in R if x['d']!=r['d']])   # leave this weekend out
print('slope range',round(min(r['beta'] for r in R),2),round(max(r['beta'] for r in R),2))
for lab,f in [('Friday close',lambda r:0),('Sunday perp price',lambda r:r['sig']),('Weekend Bell estimate (fitted on other weekends)',lambda r:r['beta']*r['sig'])]:
  e=[abs(r['g']-f(r)) for r in R];print(f'  avg miss {lab:48} {st.mean(e):.2f}%   median {st.median(e):.2f}%')
def run(b,fee,mode,seed=0):
  random.seed(seed);pl=[];vol=[]
  for r in R:
    p0=prior(r['sd0']);q=q_for(p0,b);q0=list(q);c0=C(q,b);fees=0;v=0
    if mode=='perfect': bel=[0.999 if i==bucket(r['g']) else 0.001/(N-1) for i in range(N)]
    else: bel=dist(r['beta']*r['sig'],max(r['rsd'],0.5)*(1.0 if mode=='skilled' else 1.5))
    if mode=='skilled+casual':
      for k in range(6):
        cb=dist(random.gauss(0,r['sd0']),r['sd0']);tgt=prices([0.8*a+0.2*x for a,x in zip(q,q_for(cb,b))],b)
        q,c=trade_to(q,tgt,b);fees+=fee*c;v+=c
    q,c=trade_to(q,bel,b);fees+=fee*c;v+=c
    i=bucket(r['g']);pay=q[i]-q0[i]
    pl.append(C(q,b)-c0-pay+fees);vol.append(v)
  return pl,vol
print('\nHouse = the contract acting as the other side, with a budget parameter b=$1,000 per stock per weekend')
print('max possible loss per market = b*ln(1/smallest starting odds) = $%.0f'%(1000*math.log(1/FLOOR)))
print('fee = charged on every buy, as the contract does (fee_bps; the testnet markets use 1%)')
for mode in ['perfect','skilled','skilled+casual']:
  for fee in [0.0,0.01,0.02]:
    pl,v=run(1000,fee,mode);w=sorted(pl)
    print(f'{mode:15} fee {fee:.0%}: avg ${st.mean(pl):7.0f}/market  worst ${w[0]:7.0f}  share of markets lost {sum(x<0 for x in pl)/len(pl):4.0%}  total over {len(pl)} markets ${sum(pl):9,.0f}  money traded ${sum(v):10,.0f}')
