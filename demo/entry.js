import { authStory } from "../frontend/auth-story.js";

const nativeFetch=window.fetch.bind(window);
const sandbox=new Worker("/demo-worker.js");
const pending=new Map();
let sequence=0;
sandbox.onmessage=event=>{
  const {id,status,headers,body}=event.data;
  const item=pending.get(id);
  if (!item) return;
  pending.delete(id); clearTimeout(item.timer);
  item.resolve(new Response(body,{status,headers}));
};
sandbox.onerror=()=>{
  for (const {reject,timer} of pending.values()) { clearTimeout(timer); reject(new Error("演示环境加载失败，请刷新重试。")); }
  pending.clear();
};
window.fetch=async (input,options)=>{
  const req=new Request(new URL(typeof input==="string" ? input : input.url,location.href),options || (input instanceof Request ? input : undefined));
  const url=new URL(req.url);
  if (url.origin!==location.origin) throw new Error("演示站不发送外部请求；请在正式站使用此功能。");
  if (!url.pathname.startsWith("/api/")) return nativeFetch(input,options);
  const id=++sequence;
  const body=["GET","HEAD"].includes(req.method) ? undefined : await req.arrayBuffer();
  const response=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(id);reject(new Error("演示环境响应超时，请刷新重试。"));},45000);
    pending.set(id,{resolve,reject,timer});
    sandbox.postMessage({id,url:req.url,method:req.method,headers:[...req.headers],body},body ? [body] : []);
  });
  if (url.pathname==="/api/logout") showRoles();
  return response;
};

const element=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text)el.textContent=text;return el;};
const banner=element("section","demo-banner");
banner.setAttribute("aria-label","演示站说明");
const bannerText=element("div","demo-banner-copy");
bannerText.append(element("strong","","演示网页"),element("span","","数据均为虚构。上传与修改仅在当前页面生效，刷新后全部清空。"));
const controls=element("div","demo-banner-actions");
const roleLabel=element("span","demo-current-role","请选择身份");
const switcher=element("button","demo-switch","切换身份");switcher.type="button";
controls.append(roleLabel,switcher); banner.append(bannerText,controls); document.body.prepend(banner);
const chooser=element("section","main demo-chooser");
const layout=element("div","auth-layout");
const card=element("section","panel auth-card");
const roleList=element("div","auth-form demo-login-options");
const roles=[
  ["admin","超级管理员"],
  ["counselor","辅导员"],
  ["student","学生"]
];
let loaded=false, finishFirst;
const firstChoice=new Promise(resolve=>{finishFirst=resolve;});
const status=element("p","demo-loading");status.setAttribute("role","status");
for(const [role,title] of roles){
  const button=element("button","btn demo-role",title+"登录");button.type="button";
  button.addEventListener("click",async()=>{
    for(const item of roleList.querySelectorAll("button")) item.disabled=true;
    status.textContent="正在准备本页演示环境…";
    try {
      const response=await fetch("/api/demo/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({role})});
      if (!response.ok) throw new Error("演示环境初始化失败，请刷新重试。");
      roleLabel.textContent=title; chooser.hidden=true; document.body.classList.remove("demo-choosing");
      history.replaceState(null,"",role==="student" ? "#profile" : "#admin");
      if(!loaded) { loaded=true; finishFirst(); } else window.dispatchEvent(new Event("demo-role-change"));
      status.textContent="";
    } catch(error){status.textContent=error.message;}
    finally {for(const item of roleList.querySelectorAll("button")) item.disabled=false;}
  });
  roleList.append(button);
}
const note=element("p","auth-switch demo-note","仅供演示，刷新后清空。助手为本地模拟回答。");
card.append(element("span","auth-status","演示访问"),element("h1","page-title","登录"),element("p","auth-help","无需账号和密码，选择一个身份即可进入。"),roleList,note);
roleList.append(status);
layout.append(authStory(),card);chooser.append(layout); document.querySelector(".site-header").after(chooser);
function showRoles(){chooser.hidden=false;document.body.classList.add("demo-choosing");document.body.dataset.surface="entry";document.body.dataset.page="login";}
switcher.addEventListener("click",showRoles);
showRoles();

// Downloads are also served from the tab's memory, never from a remote /api endpoint.
document.addEventListener("click",async event=>{
  const anchor=event.target.closest?.("a[href]");
  if(!anchor) return;
  const url=new URL(anchor.href,location.href);
  if(url.origin!==location.origin || !url.pathname.startsWith("/api/")) return;
  event.preventDefault();event.stopImmediatePropagation();
  try {
    const response=await fetch(url.href);
    if(!response.ok) throw new Error("演示文件暂时无法下载，请刷新后重试。");
    const disposition=response.headers.get("content-disposition") || "";
    const encoded=/filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
    const filename=encoded ? decodeURIComponent(encoded) : "演示材料";
    const href=URL.createObjectURL(await response.blob());
    const download=element("a");download.href=href;download.download=filename;download.click();
    setTimeout(()=>URL.revokeObjectURL(href),30000);
  } catch(error){status.textContent=error.message;showRoles();}
},true);

firstChoice.then(()=>import("../frontend/app.js")).catch(()=>{status.textContent="页面加载失败，请刷新重试。";showRoles();});
window.addEventListener("pagehide",()=>sandbox.terminate());
window.addEventListener("pageshow",event=>{if(event.persisted)location.reload();});
