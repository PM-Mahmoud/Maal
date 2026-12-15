<<<<<<<< HEAD:public/app/assets/Logout-DJxtcPoD.js
import{r,ad as a}from"./index-BFQY0EEh.js";const i="/login?signed_out=1";function l(){const[t,n]=r.useState(!1),[e,o]=r.useState(null);async function s(){if(t)return;n(!0),o(null);const{error:u}=await a.auth.signOut();if(u){n(!1),o("We couldn't log you out. Check your connection and try again.");return}window.location.assign(i)}return{logout:s,pending:t,error:e}}export{l as u};
========
import{r,ad as a}from"./index-D6Ix-lPA.js";const i="/login?signed_out=1";function l(){const[t,n]=r.useState(!1),[e,o]=r.useState(null);async function s(){if(t)return;n(!0),o(null);const{error:u}=await a.auth.signOut();if(u){n(!1),o("We couldn't log you out. Check your connection and try again.");return}window.location.assign(i)}return{logout:s,pending:t,error:e}}export{l as u};
>>>>>>>> origin/main:public/app/assets/Logout-HS6UJciC.js
