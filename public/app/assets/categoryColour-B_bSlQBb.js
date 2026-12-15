<<<<<<<< HEAD:public/app/assets/categoryColour-B_bSlQBb.js
import{c as e,i as c,G as f,ac as d,H as h,L as C,r as i}from"./index-BFQY0EEh.js";import{B as y}from"./ui-DvFl3vU3.js";import{R as g}from"./repeat-Csc3ypsJ.js";import{G as k}from"./graduation-cap-DjIZ72Vz.js";import{C as L}from"./car-Bwizz_VK.js";import{H as S}from"./heart-pulse-BsUToDf0.js";import{P as v}from"./piggy-bank-D1saiNTA.js";import{A as P}from"./tags-DhxanmZt.js";import{C as _}from"./credit-card-CAvVZCj3.js";import{C as b}from"./circle-dollar-sign-DZhJkoge.js";import{c as A,l as r,D as l,a as B,p as u,i as p}from"./category-colours-DjY705Pr.js";/**
========
import{c as e,i as c,G as f,ac as d,H as h,L as C,r as i}from"./index-D6Ix-lPA.js";import{B as y}from"./ui-D2erF0Ud.js";import{R as g}from"./repeat-NnQNH5nt.js";import{G as k}from"./graduation-cap-Co8bdxrx.js";import{C as L}from"./car-R-qfhA_3.js";import{H as S}from"./heart-pulse-DIDpDIrV.js";import{P as v}from"./piggy-bank-CJVDrj_t.js";import{A as P}from"./tags-CkzgS0ls.js";import{C as _}from"./credit-card-BITixGKQ.js";import{C as b}from"./circle-dollar-sign-BcFFSZNb.js";import{c as A,l as r,D as l,a as B,p as u,i as p}from"./category-colours-DjY705Pr.js";/**
>>>>>>>> origin/main:public/app/assets/categoryColour-B_FRITFi.js
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const H=[["path",{d:"M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z",key:"1v9wt8"}]],D=e("plane",H);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const G=[["path",{d:"M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z",key:"hou9p0"}],["path",{d:"M3 6h18",key:"d0wm0j"}],["path",{d:"M16 10a4 4 0 0 1-8 0",key:"1ltviw"}]],M=e("shopping-bag",G);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const N=[["path",{d:"m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8",key:"n7qcjb"}],["path",{d:"M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7",key:"d0u48b"}],["path",{d:"m2.1 21.8 6.4-6.3",key:"yn04lh"}],["path",{d:"m19 5-7 7",key:"194lzd"}]],R=e("utensils-crossed",N);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const w=[["path",{d:"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z",key:"1xq2db"}]],z=e("zap",w),E={Income:b,"Credit Card Payments":_,Transfers:P,Financial:C,"Savings & Investments":v,Housing:h,"Bills & Utilities":z,"Food & Dining":R,"Health & Wellness":S,"Auto & Transport":L,Shopping:M,"Travel & Lifestyle":D,Education:k,Children:d,"Recurring & Subscriptions":g,Business:y,"Gifts & Donations":f,Other:c};function J(t){return t&&E[t]||c}let s=[],o=null;function I(){return o||(o=fetch("/api/v1/transaction-categories",{credentials:"include"}).then(t=>t.ok?t.json():{groups:[]}).then(t=>(s=(t.groups||[]).filter(a=>a&&a.custom),s)).catch(()=>s)),o}function K(t){s=t.filter(a=>a&&a.custom!==!1),o=Promise.resolve(s)}function Q(){const[t,a]=i.useState(s);return i.useEffect(()=>{let n=!0;return I().then(m=>{n&&a(m)}),()=>{n=!1}},[]),t}function X(t,a){return r(B(t,a??s))}function Y(t,a){return r(p(t,a??s))}function tt(t,a){return A(t,a??s)}function at(t,a){return u(p(t,a??s))}function st(t){return u(l[t])}function ot(t){return r(l[t])}export{D as P,M as S,z as Z,X as a,at as b,tt as c,ot as d,Y as e,st as f,J as i,K as s,Q as u};
