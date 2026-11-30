// Optional: playwright installieren; eigener lokaler Server und kontrollierte Offline-Testdaten.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..');
const output=process.env.WEATHER_SCREENSHOTS || require('node:os').tmpdir();
(async()=>{
 const {combineHour}=await import(pathToFileURL(path.join(root,'js/ensemble.js')));
 const {fromWmo}=await import(pathToFileURL(path.join(root,'js/weather.js')));
 const H=3600e3;
 const cases=[['Schnee',73,2,1],['Eisregen',66,-2,1],['Gewitter trocken',95,18,0],['Hagel',99,12,3],['Schneeregen',73,1,2],['Schneegewitter',73,-1,1],['Klar',0,5,0],['Gewitter erneut',95,18,0]];
 const hours=cases.map(([name,code,t,p],i)=>{
  const v={t,p,cc:90,ws:15,wg:30,...fromWmo(code)};
  if(name==='Schneeregen')v.pt='sleet';
  if(name==='Schneegewitter')v.th=true;
  return {ms:Date.UTC(2026,10,30,10)+i*H,...combineHour([v,v,v])};
 });
 const saved={place:{name:'Wetter-Test',lat:0,lon:0},forecast:{hours,utcOffset:3600,sourceCount:3},sources:[{label:'Testquelle 1',ok:true},{label:'Testquelle 2',ok:true},{label:'Testquelle 3',ok:true}],loadedAt:Date.now()};
 const server=require('http').createServer((req,res)=>{
  const path=require('path');const fs=require('fs');
  const file=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html'));
  if(!file.startsWith(root+'/')){res.writeHead(403).end();return;}
  fs.readFile(file,(err,data)=>{if(err){res.writeHead(404).end();return;}res.setHeader('Content-Type',({'.js':'application/javascript','.html':'text/html','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream');res.end(data);});
 });
 await new Promise(resolve=>server.listen(8765,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH || undefined,args:['--no-sandbox']});
 const results=[];
 for(const [name,width,height] of [['phone',390,844],['fold',768,900],['ipad',1024,1366]]){
  const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,serviceWorkers:'block'});
  const page=await context.newPage();const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>route.request().url().startsWith('http://127.0.0.1:8765/')?route.continue():route.abort());
  await page.addInitScript(saved=>{
   localStorage.setItem('wetter.letzterStand',JSON.stringify(saved));
   window.paintedText=[];
   const orig=CanvasRenderingContext2D.prototype.fillText;
   CanvasRenderingContext2D.prototype.fillText=function(text,...args){window.paintedText.push(text);return orig.call(this,text,...args);};
  },saved);
  await page.goto('http://127.0.0.1:8765/');
  await page.locator('#result').waitFor({state:'visible'});
  await page.locator('#play').click();
  assert.equal(await page.locator('#hours tr:not(.day)').count(),8);
  const table=await page.locator('#hours').innerText();
  for(const expected of ['Schnee','Gefrierender Regen','Glatteis möglich','Schneeregen','Hagel möglich'])assert.ok(table.includes(expected),expected);
  assert.ok(!table.includes('Wetterart unbekannt'));
  for(let i=0;i<cases.length;i++){
   await page.locator('#scrub').evaluate((el,value)=>{el.value=String(value);el.dispatchEvent(new Event('input'));},Math.round((.06+.86*i/(cases.length-1))*1000));
   if([0,1,3,4,5].includes(i))await page.locator('#scene').screenshot({path:`${output}/weather-${name}-${i}.png`});
  }
  await page.locator('#scrub').evaluate(el=>{el.value='1000';el.dispatchEvent(new Event('input'));});
  await page.locator('#scene').screenshot({path:`${output}/weather-${name}-summary.png`});
  const text=await page.evaluate(()=>window.paintedText.join(' '));
  for(const expected of ['Schnee','Glatteis möglich','Hagel möglich','getrennte Phasen'])assert.ok(text.includes(expected),`canvas ${expected}`);
  assert.deepEqual(errors,[]);
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
  assert.equal(overflow,false);
  await page.screenshot({path:`${output}/weather-${name}-page.png`,fullPage:true});
  results.push({viewport:name,width,height,errors,overflow,rows:8});
  await context.close();
 }
 console.log(JSON.stringify(results,null,2));await browser.close();server.close();
})().catch(e=>{console.error(e);process.exit(1)});
