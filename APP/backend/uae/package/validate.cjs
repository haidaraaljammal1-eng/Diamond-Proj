const fs=require("fs"),path=require("path");
const template=require("./selectors.template.json");
async function validate(){
 const values=JSON.parse(fs.readFileSync(process.argv[2],"utf8"));
 if(!values||Object.keys(values).length!==Object.keys(template).length)throw Error();
 const browser=await require("playwright").chromium.launch();
 try{
  const page=await browser.newPage();
  let configured=0;
  for(const [key,value] of Object.entries(values)){
   if(!Object.hasOwn(template,key)||typeof value!=="string"||value.length>240||value.includes("PLACEHOLDER"))throw Error();
   if(value){
    if(!value.trim())throw Error();
    await page.evaluate(css=>document.querySelectorAll(css).length,value);
    configured++;
   }
  }
  console.log(configured,"CSS selectors parsed. Portal matches remain unverified.");
  if(configured!==Object.keys(template).length)process.exitCode=2;
 }finally{await browser.close()}
}
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(__dirname,"browsers");
validate().catch(()=>{console.error("Invalid override file or browser unavailable");process.exitCode=1});
