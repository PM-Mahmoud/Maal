import{c as s,r as c,ag as n,ah as h,ai as d,aj as u,ak as i,al as l}from"./index-2SVZlIGw.js";/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const f=[["path",{d:"M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z",key:"c3ymky"}],["path",{d:"M3.22 12H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27",key:"1uw2ng"}]],C=s("heart-pulse",f);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const m=[["path",{d:"M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z",key:"hou9p0"}],["path",{d:"M3 6h18",key:"d0wm0j"}],["path",{d:"M16 10a4 4 0 0 1-8 0",key:"1ltviw"}]],_=s("shopping-bag",m);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const y=[["path",{d:"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z",key:"1xq2db"}]],A=s("zap",y);let e=[],o=null;function g(){return o||(o=fetch("/api/v1/transaction-categories",{credentials:"include"}).then(t=>t.ok?t.json():{groups:[]}).then(t=>(e=(t.groups||[]).filter(a=>a&&a.custom),e)).catch(()=>e)),o}function M(t){e=t.filter(a=>a&&a.custom!==!1),o=Promise.resolve(e)}function S(){const[t,a]=c.useState(e);return c.useEffect(()=>{let r=!0;return g().then(p=>{r&&a(p)}),()=>{r=!1}},[]),t}function v(t,a){return n(h(t,a??e))}function L(t,a){return n(l(t,a??e))}function P(t,a){return d(t,a??e)}function V(t,a){return i(l(t,a??e))}function Z(t){return i(u[t])}function b(t){return n(u[t])}export{C as H,_ as S,A as Z,P as a,Z as b,v as c,b as d,L as e,V as i,M as s,S as u};
