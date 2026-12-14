'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Library, computePlan } = require('../server/library');
const APP_ROOT = require('../server/tools').ROOT;
const hevc = { index: 0, codec: 'hevc', profile: 'Main 10', width: 3840, height: 1600, bitDepth: 10, pixFmt: 'yuv420p10le' };

test('growing preparation waits for a safe lead and does not offer eight seconds of slow encoding as ready',()=>{
  const {hlsReadiness}=require('../server/library');
  const playlist=seconds=>'#EXTM3U\n#EXTINF:'+seconds+',\nseg-00000.m4s\n';
  assert.equal(hlsReadiness(playlist(8),7200,300).ready,false);
  assert.equal(hlsReadiness(playlist(24),7200,300).ready,true);
  assert.equal(hlsReadiness(playlist(24),120,.5).ready,false);
  assert.equal(hlsReadiness(playlist(68),120,.5).ready,true);
  assert.equal(hlsReadiness(playlist(3)+'#EXT-X-ENDLIST\n',3,.1).ready,true);
});

test('Original HEVC prepares by remuxing; H.264 compatibility conversion is explicit', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wp-compatible-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const library=new Library({config:{cacheDir:dir},tools:{ffmpeg:'unused',encoders:{hevc:'hevc_nvenc',h264:'h264_nvenc'}},save(){}});library.running={};
  const info={video:hevc,audios:[],subs:[],plan:{mode:'remux'},defaultAudioIndex:null};library.items.set('movie',{id:'movie',info,path:'source.mkv'});
  const job=library.prepare('movie',{hls:true,compress:false});assert.equal(job.opts.mustEncode,false);assert.equal(job.opts.subsOnly,false);
  library.cancel('movie');const compatible=library.prepare('movie',{hls:true,compatible:true});assert.equal(compatible.opts.mustEncode,true);
  for(const compress of [true,false]){const args=library.videoEncodeArgs(info,compress,16);assert.equal(args.hevc,false);assert.equal(args.enc,'h264_nvenc');assert.ok(args.args.includes('high'));assert.ok(!args.args.includes('p010le'));}
  library.tools.encoders={hevc:'hevc_nvenc',hevcSoftware:true};assert.equal(library.pickEncoder(info,true).enc,'libx264');
  assert.equal(computePlan({...info,container:'mov,mp4'},'.mp4').mode,'direct');
  const old={id:'movie',info,prepared:{file:'movie.mp4',video:hevc}};assert.ok(library.goodPrepared(old));
  old.prepared.video={...hevc,codec:'h264',bitDepth:8,pixFmt:'yuv420p'};assert.ok(library.goodPrepared(old));
});

test('nonfatal codec-add failures stop audio and cannot mark audio-only HLS as ready',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../public/js/file-playback.js'),'utf8');
  const {FilePlayback}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  let ready=0,fatal='',pauses=0,instance;
  class Hls{static isSupported(){return true;}static Events={MEDIA_ATTACHED:'attached',MANIFEST_PARSED:'manifest',FRAG_BUFFERED:'fragment',ERROR:'error'};static ErrorTypes={MEDIA_ERROR:'media',NETWORK_ERROR:'network'};
    constructor(){this.events={};instance=this;}on(name,fn){this.events[name]=fn;}attachMedia(){this.events.attached();}loadSource(){}destroy(){this.destroyed=true;}recoverMediaError(){assert.fail('unsupported codecs cannot be recovered');}}
  const video={readyState:4,videoWidth:0,pause(){pauses++;},removeAttribute(){},load(){}};
  const player=new FilePlayback(video,{loader:async()=>Hls,onReady:()=>ready++,onFatal:e=>fatal=e.message});await player.open({type:'hls-js',url:'/test.m3u8'});
  instance.events.fragment();assert.equal(ready,0);
  instance.events.error(null,{fatal:false,type:'media',details:'bufferAddCodecError'});
  assert.match(fatal,/H.264/);assert.equal(instance.destroyed,true);assert.ok(pauses>1);assert.equal(player.ready,false);
});

test('actual HEVC Main 10 remux preserves the codec; explicit compatibility produces H.264 in both MP4 and HLS',async t=>{
  const ffmpeg=path.join(APP_ROOT,'bin','ffmpeg.exe'),ffprobe=path.join(APP_ROOT,'bin','ffprobe.exe');if(!fs.existsSync(ffmpeg))return t.skip('FFmpeg unavailable');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wp-hevc-video-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const source=path.join(dir,'source.mkv');
  const result=spawnSync(ffmpeg,['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=10','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','10','-c:v','libx265','-pix_fmt','yuv420p10le','-x265-params','log-level=error:pools=1','-c:a','aac',source],{encoding:'utf8',windowsHide:true});assert.equal(result.status,0,result.stderr);
  const library=new Library({config:{cacheDir:dir},tools:{ffmpeg,ffprobe,encoders:{h264:'libx264',aac:'aac'}},save(){}});
  library.items.set('compatible01',{id:'compatible01',path:source,size:fs.statSync(source).size,info:{duration:10,video:{...hevc,width:320,height:180},audios:[{index:1,codec:'aac',channels:1}],defaultAudioIndex:1,subs:[],plan:{mode:'remux'}}});
  let remux=library.prepare('compatible01',{hls:true});while(['queued','running'].includes(remux.state))await new Promise(resolve=>setTimeout(resolve,30));assert.equal(remux.state,'done',remux.error);
  assert.equal(library.playable('compatible01').codec,'hevc');
  const original=spawnSync(ffprobe,['-v','error','-show_entries','stream=codec_name,pix_fmt','-of','json',library.playable('compatible01').file],{encoding:'utf8',windowsHide:true});assert.equal(original.status,0,original.stderr);
  assert.deepEqual(JSON.parse(original.stdout).streams[0],{codec_name:'hevc',pix_fmt:'yuv420p10le'});
  let live;library.once('ready',()=>{live=library.playable('compatible01');});
  const job=library.prepare('compatible01',{hls:true,compatible:true});while(['queued','running'].includes(job.state))await new Promise(resolve=>setTimeout(resolve,30));assert.equal(job.state,'done',job.error);
  assert.equal(live?.codec,'h264','growing HLS must advertise its encoded codec rather than source HEVC');
  const playable=library.playable('compatible01');assert.equal(playable.codec,'h264');
  for(const file of [playable.file,library.hlsFile('compatible01','index.m3u8')]){
    const probe=spawnSync(ffprobe,['-v','error','-show_entries','stream=codec_name,pix_fmt','-of','json',file],{encoding:'utf8',windowsHide:true});assert.equal(probe.status,0,probe.stderr);
    const streams=JSON.parse(probe.stdout).streams;assert.equal(streams[0].codec_name,'h264');assert.equal(streams[0].pix_fmt,'yuv420p');assert.equal(streams[1].codec_name,'aac');
  }
});
