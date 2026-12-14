import{c as e,am as c,aj as d,aU as f,aa as h,L as C,r as i}from"./index-C05-Tfvt.js";import{B as y}from"./briefcase-EQPOhumU.js";import{R as g,A as k}from"./repeat-CQyDRRAd.js";import{G as L}from"./graduation-cap-Bl8sr9GG.js";import{C as S}from"./car-D3_Sgili.js";import{H as v}from"./heart-pulse-_YazlFQX.js";import{P}from"./piggy-bank-CI3GlQiB.js";import{C as _}from"./credit-card-C5SBMdJ1.js";import{C as b}from"./circle-dollar-sign-Cn8W5MR0.js";import{c as A,l as r,D as l,a as B,p as u,i as p}from"./category-colours-DjY705Pr.js";/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const D=[["path",{d:"M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z",key:"1v9wt8"}]],H=e("plane",D);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const M=[["path",{d:"M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z",key:"hou9p0"}],["path",{d:"M3 6h18",key:"d0wm0j"}],["path",{d:"M16 10a4 4 0 0 1-8 0",key:"1ltviw"}]],G=e("shopping-bag",M);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const N=[["path",{d:"m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8",key:"n7qcjb"}],["path",{d:"M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7",key:"d0u48b"}],["path",{d:"m2.1 21.8 6.4-6.3",key:"yn04lh"}],["path",{d:"m19 5-7 7",key:"194lzd"}]],R=e("utensils-crossed",N);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const j=[["path",{d:"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z",key:"1xq2db"}]],w=e("zap",j),z={Income:b,"Credit Card Payments":_,Transfers:k,Financial:C,"Savings & Investments":P,Housing:h,"Bills & Utilities":w,"Food & Dining":R,"Health & Wellness":v,"Auto & Transport":S,Shopping:G,"Travel & Lifestyle":H,Education:L,Children:f,"Recurring & Subscriptions":g,Business:y,"Gifts & Donations":d,Other:c};function W(t){return t&&z[t]||c}let s=[],o=null;function E(){return o||(o=fetch("/api/v1/transaction-categories",{credentials:"include"}).then(t=>t.ok?t.json():{groups:[]}).then(t=>(s=(t.groups||[]).filter(a=>a&&a.custom),s)).catch(()=>s)),o}function J(t){s=t.filter(a=>a&&a.custom!==!1),o=Promise.resolve(s)}function K(){const[t,a]=i.useState(s);return i.useEffect(()=>{let n=!0;return E().then(m=>{n&&a(m)}),()=>{n=!1}},[]),t}function Q(t,a){return r(B(t,a??s))}function X(t,a){return r(p(t,a??s))}function Y(t,a){return A(t,a??s)}function tt(t,a){return u(p(t,a??s))}function at(t){return u(l[t])}function st(t){return r(l[t])}export{H as P,G as S,w as Z,Q as a,at as b,Y as c,st as d,tt as e,X as f,W as i,J as s,K as u};
