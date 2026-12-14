'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {spawn,spawnSync}=require('node:child_process');
const {WebSocket}=require('ws');
const {Library,analyze,buildHlsArgs}=require('../../server/library');
const {serveFile}=require('../../server/media');
const root=path.resolve(__dirname,'../..'),app=require('../../server/tools').ROOT,dir=path.join(root,'app/cache','prepared-video-proof-'+process.pid);
fs.mkdirSync(dir,{recursive:true});
const ffmpeg=path.join(app,'bin/ffmpeg.exe'),ffprobe=path.join(app,'bin/ffprobe.exe'),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let chrome,socket,server,library;
function run(args,cwd){const result=spawnSync(ffmpeg,['-hide_banner','-loglevel','error','-y',...args],{encoding:'utf8',windowsHide:true,cwd});if(result.status!==0)throw Error(result.stderr);}
(async()=>{
 let item,prepared;
 const live=process.argv[2]==='--live';
 if(!live){
 const fromLibrary=process.argv[2]==='--library-movie',remux=process.argv[2]==='--hevc-remux'||fromLibrary;
 const source=path.join(dir,'source.mkv');let input=remux?process.argv[3]:process.argv[2];
 if(fromLibrary){
  const id=input,config=JSON.parse(fs.readFileSync(path.join(app,'config.json')));
  const listing=await(await fetch('http://127.0.0.1:'+config.port+'/api/library',{headers:{'x-admin-key':config.adminKey}})).json();
  const movie=listing.items.find(movie=>movie.id===id);if(!movie)throw Error('Library movie not found');
  input=listing.folders.map(folder=>path.join(folder,movie.rel)).find(file=>fs.existsSync(file)&&require('node:crypto').createHash('sha1').update(file.toLowerCase()).digest('hex').slice(0,12)===id);
  if(!input)throw Error('Original library source not found');
 }
 if(remux&&input)run([...(fromLibrary?['-ss','120']:[]),'-i',path.resolve(input),'-t','10','-map','0:v:0','-map','0:a:0?','-c','copy',source]);
 else if(input)run(['-ss','120','-i',path.resolve(input),'-t','10','-map','0:v:0','-map','0:a:0?','-c','copy',source]);
 else run(['-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=10','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','10','-c:v','libx265','-pix_fmt','yuv420p10le','-x265-params','log-level=error:pools=1','-c:a','aac',source]);
 const probe=spawnSync(ffprobe,['-v','error','-show_format','-show_streams','-of','json',source],{encoding:'utf8',windowsHide:true});if(probe.status!==0)throw Error(probe.stderr);
 item={id:'proofvideo01',path:source,ext:'.mkv',size:fs.statSync(source).size};item.info=analyze(JSON.parse(probe.stdout),item);
 library=new Library({config:{cacheDir:dir},tools:{ffmpeg,ffprobe,encoders:{h264:'libx264',aac:'aac'}},save(){}});library.items.set(item.id,item);
 console.log('Input:',JSON.stringify({codec:item.info.video.codec,bitDepth:item.info.video.bitDepth,width:item.info.video.width,height:item.info.video.height}));
 if(remux){
  const output=path.join(dir,'hevc-remux.hls');fs.mkdirSync(output);
  const started=performance.now();run(buildHlsArgs({source,info:item.info,options:{audio:item.info.audios[0],audioMode:'surround'},sourceStreams:true,videoCodec:'hevc',stripDv:false,copyAudio:true}),output);
  const file=path.join(dir,'hevc-remux.mp4');run(['-i',source,'-map','0:v:0','-map','0:a:0?','-c','copy','-tag:v','hvc1','-movflags','+faststart',file]);
  const remuxSeconds=(performance.now()-started)/1000;
  const pixels=file=>{const result=spawnSync(ffmpeg,['-hide_banner','-loglevel','error','-i',file,'-map','0:v:0','-frames:v','8','-fps_mode','passthrough','-f','framemd5','-'],{encoding:'utf8',windowsHide:true});if(result.status!==0)throw Error(result.stderr);return result.stdout.split('\n').filter(line=>line&&!line.startsWith('#')).map(line=>line.split(',').at(-1).trim()).join();};
  if(pixels(source)!==pixels(file))throw Error('Remux changed decoded image pixels');
  console.log('PASS: decoded video pixels are identical before and after remux');
  prepared={file};library.hlsFile=(_id,name)=>/^(index\.m3u8|init\.mp4|seg-\d{5}\.m4s)$/.test(name)?path.join(output,name):null;
  console.log('Remux seconds:',remuxSeconds);
 }else{
 const job=library.prepare(item.id,{hls:true,audioMode:'stereo',compatible:true});
 while(['queued','running'].includes(job.state))await wait(100);
 if(job.state!=='done')throw Error(job.error);
 prepared=library.playable(item.id);if(prepared.codec!=='h264')throw Error('Prepared output retained HEVC');
 }
 }else{
  const id=process.argv[3];if(!/^[0-9a-f]{12}$/.test(id||''))throw Error('Invalid live movie ID');
  library=new Library({config:{cacheDir:path.join(app,'cache')},tools:{},save(){}});
  const pending=fs.existsSync(path.join(app,'cache',id+'.hls.part','index.m3u8'));
  const meta=pending?null:JSON.parse(fs.readFileSync(path.join(app,'cache',id+'.json')));
  item={id,path:path.join(dir,'unused.mp4'),info:{duration:meta?.duration||9658,video:meta?.video||{codec:'hevc',width:3840,height:1600},audios:[{index:1,codec:'aac',channels:6}],defaultAudioIndex:1,subs:[],plan:{mode:'transcode'}},prepared:meta,...(pending?{job:{state:'running',hls:{dir:id+'.hls.part',ready:true}}}:{})};
  library.items.set(id,item);prepared=library.playable(id);if(!prepared?.hls)throw Error('Live stream is not ready');
 }
 server=http.createServer((req,res)=>{
  const p=new URL(req.url,'http://test').pathname;
  if(p==='/'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><title>Prepared video proof</title><video id="video" autoplay muted playsinline></video>');}
  if(p==='/js/file-playback.js'){res.setHeader('Content-Type','text/javascript');return res.end(fs.readFileSync(path.join(root,'public/js/file-playback.js')));}
  if(p==='/vendor/hls.min.js'){res.setHeader('Content-Type','text/javascript');return res.end(fs.readFileSync(path.join(root,'node_modules/hls.js/dist/hls.light.min.js')));}
  const file=p==='/video.mp4'?prepared.file:p.startsWith('/hls/')?library.hlsFile(item.id,p.slice('/hls/'.length)):null;
  if(!file){res.writeHead(404);res.end();return;}serveFile(req,res,file);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 chrome=spawn(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--no-first-run','--no-default-browser-check','--remote-debugging-port=0',...(process.env.VIDEO_DISABLE_GPU?['--disable-gpu','--disable-accelerated-video-decode']:[]),'--user-data-dir='+path.join(dir,'chrome'),'about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe']});
 let log='';chrome.stderr.on('data',chunk=>log+=chunk);const deadline=Date.now()+15000;
 while(!/DevTools listening on (ws:\/\/[^\s]+)/.test(log)){if(Date.now()>deadline)throw Error('Chrome startup failed');await wait(100);}
 const endpoint=/DevTools listening on (ws:\/\/[^\s]+)/.exec(log)[1],pages=await(await fetch(new URL('/json/list',endpoint.replace('ws:','http:')))).json();
 socket=new WebSocket(pages.find(page=>page.type==='page').webSocketDebuggerUrl);await new Promise(resolve=>socket.once('open',resolve));
 let next=0;const pending=new Map();socket.on('message',raw=>{const msg=JSON.parse(raw);if(msg.id){const fn=pending.get(msg.id);pending.delete(msg.id);msg.error?fn.reject(msg.error):fn.resolve(msg.result);}});
 const call=(method,params)=>new Promise((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));});
 await call('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});await wait(300);
 const expression=`(async()=>{
 const {FilePlayback}=await import('/js/file-playback.js');const video=document.getElementById('video'),errors=[];let ready=false;
 const playback=new FilePlayback(video,{onReady:()=>ready=true,onFatal:error=>errors.push(error.message)});
 const results=[], recoverable=[];
 for(const type of ${JSON.stringify(process.argv[2]==='--live'?['hls-js']:['hls-js','direct'])}){
  ready=false;await playback.open({type,url:type==='direct'?'/video.mp4':'/hls/index.m3u8'});
  if(playback.hls)playback.hls.on(Hls.Events.ERROR,(_event,data)=>{
   const events=data.fatal?errors:recoverable;
   events.push({details:data.details,reason:data.reason,error:data.error?.message});
  });
  await Promise.race([video.play(),new Promise((_,reject)=>setTimeout(()=>reject(Error('Video startup timed out: '+errors.join())),8000))]);
  const end=performance.now()+15000,initial=video.getVideoPlaybackQuality().totalVideoFrames;
  while(video.videoWidth===0||video.currentTime<.5||video.getVideoPlaybackQuality().totalVideoFrames-initial<8){if(errors.length||video.error)throw Error(errors.join()||video.error.message);if(performance.now()>end)throw Error('Video produced no frames');await new Promise(resolve=>setTimeout(resolve,50));}
  results.push({type,width:video.videoWidth,height:video.videoHeight,frames:video.getVideoPlaybackQuality().totalVideoFrames-initial,audio:video.captureStream().getAudioTracks().length,ready:type==='direct'||ready});playback.close();
 }
 return{results,errors,recoverable,hevcMSE:MediaSource.isTypeSupported('video/mp4; codecs="hvc1.2.4.L150.B0"'),avcMSE:MediaSource.isTypeSupported('video/mp4; codecs="avc1.640033"')};
 })()`;
 const result=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
 const proof=result.result.value;if(proof.errors.length||proof.results.some(result=>!result.ready||result.audio!==1))throw Error(JSON.stringify(proof));
 console.log('PASS:',JSON.stringify(proof));fs.writeFileSync(path.join(root,'app/cache/prepared-video-proof.json'),JSON.stringify(proof,null,2));await call('Browser.close',{});
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{socket?.close();chrome?.kill();server?.close();library?.shutdown();});
