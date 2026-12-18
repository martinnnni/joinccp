import { build } from "esbuild";
import { cp,readFile,readdir,writeFile,mkdir,rm } from "node:fs/promises";
import { resolve } from "node:path";

const output=resolve("public-demo");
// A fixed build directory; never read or copy local databases, env files, user documents, or production data.
await mkdir(output,{recursive:true});
await cp("public",output,{recursive:true});
await rm(resolve(output,"app.js"),{force:true});
const migrations=await Promise.all((await readdir("migrations")).filter(n=>/^\d+.*\.sql$/.test(n)).sort().map(n=>readFile("migrations/"+n,"utf8")));
await build({entryPoints:["demo/worker.js"],bundle:true,format:"iife",platform:"browser",target:"es2020",minify:true,outfile:resolve(output,"demo-worker.js"),
  define:{"process.env.NODE_ENV":'"production"'},
  plugins:[{name:"demo-migrations",setup(build){build.onResolve({filter:/^demo:migrations$/},()=>({path:"schema",namespace:"demo"}));build.onLoad({filter:/.*/,namespace:"demo"},()=>({contents:"export default "+JSON.stringify(migrations),loader:"js"}));}}]});
await build({entryPoints:["demo/entry.js"],bundle:true,format:"iife",platform:"browser",target:"es2018",minify:true,external:["/pdf.min.js","/ocr/tesseract.esm.min.js"],outfile:resolve(output,"app.js")});
await cp("node_modules/sql.js/dist/sql-wasm.wasm",resolve(output,"demo-sql.wasm"));
await cp("demo/demo.css",resolve(output,"demo.css"));
let html=await readFile("public/index.html","utf8");
html=html.replace("<title>","<title>演示站 · ").replace('<script defer src="/app.js"></script>','<link rel="stylesheet" href="/demo.css">\n  <script defer src="/app.js"></script>');
await writeFile(resolve(output,"index.html"),html);
let headers=await readFile("public/_headers","utf8");
headers=headers.replace("connect-src 'self';","connect-src 'self'; worker-src 'self' blob:;");
// Existing shared components create dynamic style elements/attributes (watermark, progress and previews).
// Permit styles in the synthetic demo only; script execution remains restricted to self-hosted files.
headers=headers.replace("style-src 'self';","style-src 'self' 'unsafe-inline';");
await writeFile(resolve(output,"_headers"),headers);
console.log("演示站构建完成：浏览器内存数据库，无 D1/R2/API 密钥绑定。");
