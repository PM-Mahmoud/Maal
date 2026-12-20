import{E as c}from"./ellipsis-BOvgjLmE.js";import{G as p}from"./gift-CttglDKF.js";import{B as d}from"./briefcase-BGWtfqiz.js";import{R as C}from"./repeat-DQeQkWX3.js";import{B as h}from"./baby-BK_gwA2Q.js";import{G as g}from"./graduation-cap-X9teFM-E.js";import{c as a,r as n}from"./index-DhyM8G50.js";import{S as y}from"./shopping-bag-Cpo_eNa6.js";import{C as L}from"./car-CgpKaG8O.js";import{H as S}from"./heart-pulse-CfDwXwB7.js";import{H as k}from"./house-CiwzfYnp.js";import{P}from"./piggy-bank-CwCV_l7o.js";import{L as v}from"./landmark-atRBVmeq.js";import{A as B}from"./tags-BJcYsGrU.js";import{C as A}from"./credit-card-COTBD8kJ.js";import{C as H}from"./circle-dollar-sign-_eneEX7i.js";import{c as _,l as e,D as l,a as b,p as u,i as m}from"./category-colours-DjY705Pr.js";/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const D=[["path",{d:"M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z",key:"1v9wt8"}]],G=a("plane",D);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const E=[["path",{d:"m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8",key:"n7qcjb"}],["path",{d:"M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7",key:"d0u48b"}],["path",{d:"m2.1 21.8 6.4-6.3",key:"yn04lh"}],["path",{d:"m19 5-7 7",key:"194lzd"}]],R=a("utensils-crossed",E);/**
 * @license lucide-react v0.503.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const z=[["path",{d:"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z",key:"1xq2db"}]],I=a("zap",z),N={Income:H,"Credit Card Payments":A,Transfers:B,Financial:v,"Savings & Investments":P,Housing:k,"Bills & Utilities":I,"Food & Dining":R,"Health & Wellness":S,"Auto & Transport":L,Shopping:y,"Travel & Lifestyle":G,Education:g,Children:h,"Recurring & Subscriptions":C,Business:d,"Gifts & Donations":p,Other:c};function tt(t){return t&&N[t]||c}let r=[],s=null;function O(){return s||(s=fetch("/api/v1/transaction-categories",{credentials:"include"}).then(t=>t.ok?t.json():{groups:[]}).then(t=>(r=(t.groups||[]).filter(o=>o&&o.custom),r)).catch(()=>r)),s}function ot(t){r=t.filter(o=>o&&o.custom!==!1),s=Promise.resolve(r)}function rt(){const[t,o]=n.useState(r);return n.useEffect(()=>{let i=!0;return O().then(f=>{i&&o(f)}),()=>{i=!1}},[]),t}function st(t,o){return e(b(t,o??r))}function at(t,o){return e(m(t,o??r))}function et(t,o){return _(t,o??r)}function it(t,o){return u(m(t,o??r))}function nt(t){return u(l[t])}function ct(t){return e(l[t])}export{G as P,I as Z,st as a,it as b,et as c,ct as d,at as e,nt as f,tt as i,ot as s,rt as u};
