import{c as u,r,am as s,an as f,ao as d,ap as c,aq as i,ar as l}from"./index-DLe4YC_z.js";/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const h=[["path",{d:"M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z",key:"hou9p0"}],["path",{d:"M3 6h18",key:"d0wm0j"}],["path",{d:"M16 10a4 4 0 0 1-8 0",key:"1ltviw"}]],y=u("shopping-bag",h);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const m=[["path",{d:"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z",key:"1xq2db"}]],k=u("zap",m);let o=[],e=null;function C(){return e||(e=fetch("/api/v1/transaction-categories",{credentials:"include"}).then(t=>t.ok?t.json():{groups:[]}).then(t=>(o=(t.groups||[]).filter(a=>a&&a.custom),o)).catch(()=>o)),e}function S(t){o=t.filter(a=>a&&a.custom!==!1),e=Promise.resolve(o)}function v(){const[t,a]=r.useState(o);return r.useEffect(()=>{let n=!0;return C().then(p=>{n&&a(p)}),()=>{n=!1}},[]),t}function _(t,a){return s(f(t,a??o))}function A(t,a){return s(l(t,a??o))}function L(t,a){return d(t,a??o)}function M(t,a){return i(l(t,a??o))}function V(t){return i(c[t])}function b(t){return s(c[t])}export{y as S,k as Z,L as a,V as b,_ as c,b as d,A as e,M as i,S as s,v as u};
