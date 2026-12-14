// Run from APP/backend after npm ci. Supply a fresh output directory.
const fs=require("fs"),path=require("path"),crypto=require("crypto"),{execFileSync:exec}=require("child_process");
const out=path.resolve(process.argv[2]),dir=path.join(out,"payload");
const name="Diamond-UAE-Worker-1.0.0-rc.1-win-x64";
if(process.version!=="v24.18.0"||process.platform!=="win32"||process.arch!=="x64")throw Error("Use Node v24.18.0 Windows x64");
const copy=(from,to)=>fs.cpSync(from,path.join(dir,to),{recursive:true});
const go=(target,file,flags="")=>exec("go",["build","-trimpath","-buildvcs=false","-ldflags","-s -w "+flags,"-o",file,"./"+target],{cwd:"uae",stdio:"inherit"});
const sha=f=>crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
if(process.argv[3]!=="final"){
 fs.mkdirSync(out);copy("uae/package",".");
 copy(process.execPath,"node.exe");
 copy(process.argv[3],"licenses/node.txt");
 copy(path.join(exec("go",["env","GOROOT"]).toString().trim(),"LICENSE"),"licenses/go.txt");
 copy(path.join(exec("go",["env","GOMODCACHE"]).toString().trim(),"golang.org/x/sys@v0.42.0/LICENSE"),"licenses/sys.txt");
 for(const p of ["playwright","playwright-core"])copy("node_modules/"+p,"node_modules/"+p);
 const revision=require("../node_modules/playwright-core/browsers.json").browsers.find(b=>b.name==="chromium-headless-shell").revision;
 const shell="chromium_headless_shell-"+revision;
 copy(path.join(process.env.LOCALAPPDATA,"ms-playwright",shell),"browsers/"+shell);
 go("host",path.join(dir,"host.exe"));
}
copy("uae/package",".");
const result = require("esbuild").buildSync({entryPoints:["src/tars-worker/windows.ts"],platform:"node",bundle:true,target:"node24",
 outfile:path.join(dir,"engine.cjs"),external:["playwright"],metafile:true});
for(const p of new Set(Object.keys(result.metafile.inputs).filter(i=>i.startsWith("node_modules/")).map(i=>i.split("/")[1]))){
 const file=fs.readdirSync("node_modules/"+p).find(f=>/^licen[sc]e/i.test(f));
 if(!file)throw Error("Missing license "+p);
 copy("node_modules/"+p+"/"+file,"licenses/"+p+".txt");
}
const keys=Object.keys(require("esbuild").buildSync({entryPoints:["src/tars-worker/selectors/tars.selectors.ts"],platform:"node",bundle:true,write:false}).outputFiles.reduce((mod,f)=>{new Function("module",f.text)(mod);return mod},{exports:{}}).exports.TARS_PORTAL_SELECTORS);
fs.writeFileSync(path.join(dir,"selectors.template.json"),JSON.stringify(Object.fromEntries(keys.map(k=>[k,""])),null,2));
exec(path.join(dir,"node.exe"),[path.join(dir,"gate.cjs"),"browser"],{cwd:dir,stdio:"inherit",env:{...process.env,PLAYWRIGHT_BROWSERS_PATH:path.join(dir,"browsers")}});
// Chromium can open debug.log next to the development binary during the smoke test.
const trace=path.join(dir,"browsers","chromium_headless_shell-1243","chrome-headless-shell-win64","debug.log");
if(fs.existsSync(trace))fs.unlinkSync(trace);
if(process.argv[4]==="stage")process.exit();
const all=fs.readdirSync(dir,{recursive:true}).filter(i=>i!=="SHA256SUMS"&&fs.statSync(path.join(dir,i)).isFile()).sort();
if(all.some(f=>/\.(log|env|bak)$/i.test(f)))throw Error("Runtime data in payload");
const manifest=path.join(dir,"SHA256SUMS");
fs.writeFileSync(manifest,all.map(i=>sha(path.join(dir,i))+"  "+i.replaceAll("\\","/")).join("\n")+"\n");
const zip=path.join(out,name+".zip"),exe=path.join(out,name+"-Setup.exe");
go("setup",exe,"-X main.digest="+sha(manifest));
exec("tar.exe",["-a","-cf",zip,"-C",dir,...fs.readdirSync(dir)],{stdio:"inherit"});
fs.appendFileSync(exe,fs.readFileSync(zip));
fs.writeFileSync(path.join(out,"SHA256SUMS"),[manifest,zip,exe].map(f=>sha(f)+"  "+path.relative(out,f)).join("\n")+"\n");
