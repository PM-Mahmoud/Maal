import{c as u,r,az as s,aA as p,aB as d,aC as c,aD as i,aE as l}from"./index-BhoKksaV.js";/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const h=[["path",{d:"M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z",key:"hou9p0"}],["path",{d:"M3 6h18",key:"d0wm0j"}],["path",{d:"M16 10a4 4 0 0 1-8 0",key:"1ltviw"}]],y=u("shopping-bag",h);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const m=[["path",{d:"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z",key:"1xq2db"}]],k=u("zap",m);let e=[],o=null;function C(){return o||(o=fetch("/api/v1/transaction-categories",{credentials:"include"}).then(t=>t.ok?t.json():{groups:[]}).then(t=>(e=(t.groups||[]).filter(a=>a&&a.custom),e)).catch(()=>e)),o}function S(t){e=t.filter(a=>a&&a.custom!==!1),o=Promise.resolve(e)}function v(){const[t,a]=r.useState(e);return r.useEffect(()=>{let n=!0;return C().then(f=>{n&&a(f)}),()=>{n=!1}},[]),t}function A(t,a){return s(p(t,a??e))}function _(t,a){return s(l(t,a??e))}function L(t,a){return d(t,a??e)}function M(t,a){return i(l(t,a??e))}function V(t){return i(c[t])}function b(t){return s(c[t])}export{y as S,k as Z,L as a,V as b,A as c,b as d,_ as e,M as i,S as s,v as u};
