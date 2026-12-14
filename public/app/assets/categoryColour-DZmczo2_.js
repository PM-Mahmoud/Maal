import{E as c}from"./ellipsis-BSSmnje0.js";import{G as f}from"./gift-BOtIottU.js";import{B as d}from"./briefcase-Yc-C5Tuc.js";import{R as h,A as C}from"./repeat-BC9zjYpF.js";import{B as y}from"./baby-IJgOlua3.js";import{G as g}from"./graduation-cap-D_FrivFN.js";import{c as r,$ as k,aG as L,r as i,aH as e,aI as l,aJ as S,aK as u,aL as m}from"./index-B2LZ6Rny.js";import{C as v}from"./car-BW1zyoFs.js";import{H as _}from"./heart-pulse-C9N_Xiu1.js";import{H as B}from"./house-9HB-Et98.js";import{L as H}from"./landmark-BOaSkVE_.js";import{C as P}from"./credit-card-D_52-1xu.js";import{C as b}from"./circle-dollar-sign-CiMiRvCD.js";/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const A=[["path",{d:"M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z",key:"1v9wt8"}]],G=r("plane",A);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const M=[["path",{d:"M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z",key:"hou9p0"}],["path",{d:"M3 6h18",key:"d0wm0j"}],["path",{d:"M16 10a4 4 0 0 1-8 0",key:"1ltviw"}]],D=r("shopping-bag",M);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const E=[["path",{d:"m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8",key:"n7qcjb"}],["path",{d:"M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7",key:"d0u48b"}],["path",{d:"m2.1 21.8 6.4-6.3",key:"yn04lh"}],["path",{d:"m19 5-7 7",key:"194lzd"}]],I=r("utensils-crossed",E);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const N=[["path",{d:"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z",key:"1xq2db"}]],R=r("zap",N),w={Income:b,"Credit Card Payments":P,Transfers:C,Financial:H,"Savings & Investments":k,Housing:B,"Bills & Utilities":R,"Food & Dining":I,"Health & Wellness":_,"Auto & Transport":v,Shopping:D,"Travel & Lifestyle":G,Education:g,Children:y,"Recurring & Subscriptions":h,Business:d,"Gifts & Donations":f,Other:c};function Q(t){return t&&w[t]||c}let o=[],s=null;function z(){return s||(s=fetch("/api/v1/transaction-categories",{credentials:"include"}).then(t=>t.ok?t.json():{groups:[]}).then(t=>(o=(t.groups||[]).filter(a=>a&&a.custom),o)).catch(()=>o)),s}function X(t){o=t.filter(a=>a&&a.custom!==!1),s=Promise.resolve(o)}function Y(){const[t,a]=i.useState(o);return i.useEffect(()=>{let n=!0;return z().then(p=>{n&&a(p)}),()=>{n=!1}},[]),t}function tt(t,a){return e(S(t,a??o))}function at(t,a){return e(m(t,a??o))}function ot(t,a){return L(t,a??o)}function st(t,a){return u(m(t,a??o))}function rt(t){return u(l[t])}function et(t){return e(l[t])}export{G as P,D as S,R as Z,tt as a,rt as b,ot as c,et as d,st as e,at as f,Q as i,X as s,Y as u};
