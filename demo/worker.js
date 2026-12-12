import initSqlJs from "sql.js";
import migrations from "demo:migrations";
import { createDemoRuntime } from "./runtime.js";
import { demoModel } from "./model.js";

// WASM is the only runtime asset fetched. API/model requests are handled entirely in memory.
const nativeFetch=globalThis.fetch.bind(globalThis);
globalThis.fetch=async (input,options) => {
  const url=new URL(typeof input === "string" ? input : input.url,self.location.href);
  if (url.origin===self.location.origin && url.pathname==="/demo-sql.wasm") return nativeFetch(input,options);
  if (url.href==="https://api.deepseek.com/chat/completions") {
    const payload=JSON.parse(options.body);
    return Response.json({choices:[{message:{content:demoModel(payload)}}]});
  }
  throw new Error("演示模式不允许发送外部请求");
};
const ready=initSqlJs({locateFile:()=>"/demo-sql.wasm"}).then(SQL=>createDemoRuntime(SQL,migrations));
// Serialize requests so async D1-compatible transactions cannot interleave in a single SQLite connection.
let queue=Promise.resolve();
self.onmessage=event => {
  queue=queue.catch(()=>{}).then(async()=>{
    const {id,url,method,headers,body}=event.data;
    try {
      const runtime=await ready;
      const response=await runtime.fetch(new Request(url,{method,headers,...(body ? {body} : {})}));
      const bytes=await response.arrayBuffer();
      self.postMessage({id,status:response.status,headers:[...response.headers],body:bytes},[bytes]);
    } catch {
      self.postMessage({id,status:503,headers:[["content-type","application/json"]],body:new TextEncoder().encode(JSON.stringify({ok:false,error:"演示环境暂时不可用，请刷新重试。"})).buffer});
    }
  });
};
