import test from 'node:test';import assert from 'node:assert/strict';import {nextCustomer,forecast,SERVICE} from './logic.js';const n=100000000;const w=(token,arrival)=>({token,arrival,type:'walkin',status:'waiting'});const a=(token,scheduled,arrival=n)=>({token,arrival,scheduled,type:'appointment',status:'waiting'});
test('due appointment has priority over earlier walk-in',()=>assert.equal(nextCustomer([w('Q001',n-100),a('Q002',n)],n).token,'Q002'));
test('walk-ins FIFO when appointment not due',()=>assert.equal(nextCustomer([w('Q002',n-10),w('Q001',n-20),a('Q003',n+SERVICE)],n).token,'Q001'));
test('future appointment not served early',()=>{assert.equal(nextCustomer([a('Q001',n+SERVICE)],n),null);assert.equal(forecast([a('Q001',n+SERVICE)],n)[0].wait,15)});
test('forecast accounts for active service and future due priority',()=>{const active={...w('Q000',n-100),status:'serving',started:n-5*60000};const q=[active,w('Q001',n-100),a('Q002',n+5*60000)];assert.deepEqual(forecast(q,n).map(x=>[x.token,x.wait]),[['Q002',10],['Q001',25]])});
test('earlier walk-in starts even when appointment soon, nonpreemptive',()=>assert.deepEqual(forecast([w('Q001',n-1),a('Q002',n+5*60000)],n).map(x=>[x.token,x.wait]),[['Q001',0],['Q002',15]]));
test('same appointment time breaks tie by arrival',()=>assert.equal(nextCustomer([a('Q002',n,n-1),a('Q001',n,n-2)],n).token,'Q001'));
