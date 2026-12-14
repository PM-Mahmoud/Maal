async function n(){try{const t=await fetch("/api/v1/usage",{credentials:"include"});return t.ok?await t.json():null}catch{return null}}export{n as g};
