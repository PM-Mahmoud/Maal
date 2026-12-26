import{E as c}from"./ellipsis-Buu_wN2P.js";import{c as a,r as i}from"./index-Cuf_-Djt.js";import{G as p}from"./gift-B7LCobzF.js";import{B as d}from"./briefcase-DXGrY4QH.js";import{R as C}from"./repeat-DqCTZBAT.js";import{B as h}from"./baby-DcIWOZ9z.js";import{G as y}from"./graduation-cap-CkDVg8vf.js";import{S as g}from"./shopping-bag-BATV8CTc.js";import{C as S}from"./car-CR1JvKsb.js";import{H as L}from"./heart-pulse-CWuqd0mI.js";import{Z as k}from"./zap-rzoGnkN1.js";import{H as P}from"./house-CB1_dbHr.js";import{P as v}from"./piggy-bank-DHHgAXE-.js";import{L as B}from"./landmark-DAedezgw.js";import{A as H}from"./tags-DmaqAiJt.js";import{C as _}from"./credit-card-Dr9Az2sd.js";import{C as D}from"./circle-dollar-sign-Dc-5C9No.js";import{c as G,l as e,D as l,a as b,p as m,i as u}from"./category-colours-DITsi1Iw.js";/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const A=[["path",{d:"M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z",key:"1v9wt8"}]],E=a("plane",A);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const O=[["path",{d:"M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z",key:"1ffxy3"}],["path",{d:"m21.854 2.147-10.94 10.939",key:"12cjpa"}]],R=a("send",O);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const T=[["path",{d:"m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8",key:"n7qcjb"}],["path",{d:"M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7",key:"d0u48b"}],["path",{d:"m2.1 21.8 6.4-6.3",key:"yn04lh"}],["path",{d:"m19 5-7 7",key:"194lzd"}]],I=a("utensils-crossed",T),N={Income:D,"Credit Card Payments":_,Transfers:H,Financial:B,"Savings & Investments":v,Housing:P,"Bills & Utilities":k,"Food & Dining":I,"Health & Wellness":L,"Auto & Transport":S,Shopping:g,"Travel & Lifestyle":E,Education:y,Children:h,"Recurring & Subscriptions":C,Business:d,"Gifts & Donations":p,"Transfers to Others":R,Other:c};function rt(t){return t&&N[t]||c}let r=[],s=null;function j(){return s||(s=fetch("/api/v1/transaction-categories",{credentials:"include"}).then(t=>t.ok?t.json():{groups:[]}).then(t=>(r=(t.groups||[]).filter(o=>o&&o.custom),r)).catch(()=>r)),s}function st(t){r=t.filter(o=>o&&o.custom!==!1),s=Promise.resolve(r)}function at(){const[t,o]=i.useState(r);return i.useEffect(()=>{let n=!0;return j().then(f=>{n&&o(f)}),()=>{n=!1}},[]),t}function et(t,o){return e(b(t,o??r))}function nt(t,o){return e(u(t,o??r))}function it(t,o){return G(t,o??r)}function ct(t,o){return m(u(t,o??r))}function lt(t){return m(l[t])}function mt(t){return e(l[t])}export{E as P,R as S,et as a,ct as b,it as c,mt as d,nt as e,lt as f,rt as i,st as s,at as u};
