import{E as c}from"./ellipsis-C294lM2A.js";import{G as f}from"./gift-CvnmPcze.js";import{B as d}from"./ui-CVaZYNfy.js";import{R as h}from"./repeat-D0ou9x6j.js";import{B as C}from"./baby-BB0OksXO.js";import{G as y}from"./graduation-cap-MLUuybku.js";import{c as r,r as i}from"./index-CR0BgpjE.js";import{C as g}from"./car-CP8-OO5C.js";import{H as k}from"./heart-pulse-CPd3dhCR.js";import{H as L}from"./house-Bx14VkXn.js";import{P as S}from"./piggy-bank-KMGNzM5I.js";import{L as v}from"./landmark-Cf-j2_dm.js";import{A as P}from"./tags-CVLHuBvJ.js";import{C as _}from"./credit-card-BM7jvjUB.js";import{C as B}from"./circle-dollar-sign-DbEZRuGG.js";import{c as b,l as e,D as l,a as A,p as u,i as m}from"./category-colours-DjY705Pr.js";/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const H=[["path",{d:"M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z",key:"1v9wt8"}]],D=r("plane",H);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const G=[["path",{d:"M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z",key:"hou9p0"}],["path",{d:"M3 6h18",key:"d0wm0j"}],["path",{d:"M16 10a4 4 0 0 1-8 0",key:"1ltviw"}]],M=r("shopping-bag",G);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const E=[["path",{d:"m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8",key:"n7qcjb"}],["path",{d:"M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7",key:"d0u48b"}],["path",{d:"m2.1 21.8 6.4-6.3",key:"yn04lh"}],["path",{d:"m19 5-7 7",key:"194lzd"}]],N=r("utensils-crossed",E);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const R=[["path",{d:"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z",key:"1xq2db"}]],w=r("zap",R),z={Income:B,"Credit Card Payments":_,Transfers:P,Financial:v,"Savings & Investments":S,Housing:L,"Bills & Utilities":w,"Food & Dining":N,"Health & Wellness":k,"Auto & Transport":g,Shopping:M,"Travel & Lifestyle":D,Education:y,Children:C,"Recurring & Subscriptions":h,Business:d,"Gifts & Donations":f,Other:c};function tt(t){return t&&z[t]||c}let a=[],s=null;function I(){return s||(s=fetch("/api/v1/transaction-categories",{credentials:"include"}).then(t=>t.ok?t.json():{groups:[]}).then(t=>(a=(t.groups||[]).filter(o=>o&&o.custom),a)).catch(()=>a)),s}function ot(t){a=t.filter(o=>o&&o.custom!==!1),s=Promise.resolve(a)}function at(){const[t,o]=i.useState(a);return i.useEffect(()=>{let n=!0;return I().then(p=>{n&&o(p)}),()=>{n=!1}},[]),t}function st(t,o){return e(A(t,o??a))}function rt(t,o){return e(m(t,o??a))}function et(t,o){return b(t,o??a)}function nt(t,o){return u(m(t,o??a))}function it(t){return u(l[t])}function ct(t){return e(l[t])}export{D as P,M as S,w as Z,st as a,nt as b,et as c,ct as d,rt as e,it as f,tt as i,ot as s,at as u};
