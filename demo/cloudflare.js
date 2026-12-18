// The public demo has no database, object storage, production API proxy, or AI bindings.
export default {
  async fetch(request,env) {
    if(new URL(request.url).pathname.startsWith("/api/")) return Response.json({ok:false,error:"演示接口仅在浏览器内存中运行，请打开演示网页。"},{status:404,headers:{"cache-control":"no-store"}});
    const response=await env.ASSETS.fetch(request);
    const headers=new Headers(response.headers);
    headers.set("cache-control","no-store");
    return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
  }
};
