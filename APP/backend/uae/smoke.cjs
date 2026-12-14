const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),http=require("node:http");
const assert=require("node:assert/strict"),{spawn}=require("node:child_process"),{once}=require("node:events");
const dir=path.resolve(process.argv[2]),state=fs.mkdtempSync(path.join(os.tmpdir(),"Diamond UAE-"));
const token=require("node:crypto").randomUUID(),device=require("node:crypto").randomUUID();
let auth=false,calls=0;
const server=http.createServer((req,res)=>{
 calls++;
 assert.equal(req.headers.authorization,"Bearer "+token);
 assert.equal(req.url,"/api/v1/tars-worker/device-health");
 res.writeHead(auth?200:403,{"content-type":"application/json"});
 res.end(JSON.stringify({data:{accepted:auth,poll:true},secret:token}));
});
async function check(){
 const child=spawn(path.join(dir,"node.exe"),[path.join(dir,"gate.cjs")],{cwd:dir,env:{SystemRoot:process.env.SystemRoot,TEMP:state,TMP:state,PLAYWRIGHT_BROWSERS_PATH:path.join(dir,"browsers")},stdio:["pipe","inherit","inherit"]});
 const exit=once(child,"exit");
 try{
  child.stdin.write(JSON.stringify({Config:{Device:device,Mode:"DISCOVERY",Url:"http://127.0.0.1:18786/api/v1/tars-worker"},State:state,Key:Buffer.from(token,"utf16le").toString("base64")})+"\n");
  async function wait(predicate){
   for(let i=0;i<180;i++){
    if(child.exitCode!==null)throw Error("early exit");
    await new Promise(r=>setTimeout(r,500));
    if(!fs.existsSync(path.join(state,"health.json")))continue;
    const raw=fs.readFileSync(path.join(state,"health.json"),"utf8");
    assert(!raw.includes(token));const h=JSON.parse(raw);
    if(predicate(h)){console.log(h.browser,h.connectivity,h.error);return}
   }throw Error("timeout");
  }
  await wait(h=>h.error==="API_UNAVAILABLE");
  server.listen(18786,"127.0.0.1");await once(server,"listening");
  await wait(h=>h.error==="AUTH_DENIED");auth=true;
  await wait(h=>h.connectivity==="ONLINE"&&h.browser==="OK");auth=false;
  await wait(h=>h.error==="AUTH_DENIED"&&h.lastHeartbeat);
  child.stdin.end();assert.equal((await exit)[0],0);console.log("PASS",calls);
 }finally{child.kill();server.close()}
}
check().catch(e=>{console.error(e);process.exitCode=1});
