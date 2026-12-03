export const SERVICE=15*60*1000;
const waiting=(q)=>q.filter(x=>x.status==='waiting');
const byArrival=(a,b)=>a.arrival-b.arrival||a.token.localeCompare(b.token);
export function nextCustomer(q,now){const w=waiting(q);return w.filter(x=>x.type==='appointment'&&x.scheduled<=now).sort((a,b)=>a.scheduled-b.scheduled||byArrival(a,b))[0]||w.filter(x=>x.type==='walkin').sort(byArrival)[0]||null;}
export function forecast(q,now){let t=now;const active=q.find(x=>x.status==='serving');if(active)t=Math.max(now,active.started+SERVICE);let pending=waiting(q).slice(),out=[];while(pending.length){let next=nextCustomer(pending,t);if(!next){t=Math.max(t,Math.min(...pending.map(x=>x.scheduled)));next=nextCustomer(pending,t);}if(!next)break;out.push({...next,position:out.length+1,wait:Math.max(0,Math.ceil((t-now)/60000))});t+=SERVICE;pending=pending.filter(x=>x.token!==next.token);}return out;}
