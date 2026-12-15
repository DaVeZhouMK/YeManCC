"""Production Worker/WinHTTP checks; all writes and transport stay in a fresh fixture."""
import argparse, hashlib, json, pathlib, subprocess, sys, time
from urllib.parse import parse_qs, urlparse
from shared_game_media_parallel_resume_fixture import Fixture, HOST, INIT, payload, box

def main():
    ap=argparse.ArgumentParser();ap.add_argument('--exe',type=pathlib.Path,required=True);ap.add_argument('--out',type=pathlib.Path,required=True);ap.add_argument('--captured-page',type=pathlib.Path);ap.add_argument('--case',action='append');args=ap.parse_args()
    if args.out.exists():raise ValueError('fresh output required')
    args.out.mkdir(parents=True);reports=[]
    cases=['same-game-formal','same-game-extras','different-game-trailer','different-game-extras','encoded-extras','quoted-formal','legacy-metadata','slow-bytes','slow-metadata','session']
    unavailable_cases=['slot-static-store-unavailable','slot-dynamic-store-unavailable','slot-static-not-game','slot-dynamic-not-game']
    slot_cases=['slot-static-page-fails','slot-static-no-videos','slot-dynamic-no-poster','slot-dynamic-bad-poster']
    partial_missing_cases=['pair-no-video-poster-fails','pair-no-poster-video-fails']
    pair_cases=['pair-page-fails','cached-pair-page-fails']
    demo_cases=['demo-static','demo-pair','demo-mismatched-id','demo-music','demo-dlc','demo-manual-retry','demo-region-fallback']
    poster_cases=['poster-empty-raw','poster-unused-malformed-background','poster-raw-priority','poster-raw-absent','poster-both-empty']
    overlap_cases=['route-hls-overlap','route-hls-last','route-hls-overlap-fallback','route-hls-overlap-interrupted','route-hls-unconfirmed-peer']
    return_cases=['route-hls-direct-unavailable','route-hls-direct-503','route-hls-direct-429']
    playlist_cases=['route-hls-playlist-dual','route-hls-playlist-single','route-hls-playlist-segment','route-hls-playlist-unknown']
    hls_route_cases=['route-hls','route-hls-invalid-manifest','route-hls-slow','route-hls-slow-sequence','route-hls-slow-final','route-hls-slow-both-passes',*overlap_cases,*return_cases,*playlist_cases]
    mp4_hold_cases=['route-mp4-keep-local','route-mp4-switch-fast','route-mp4-keep-limit',
                    'route-mp4-keep-mismatch','route-mp4-keep-native']
    mp4_slow_cases=['route-mp4-slow-final','route-mp4-near-end','route-mp4-slow-both','route-mp4-wrong-content',
                    'route-mp4-late-302','route-mp4-removed-302',*mp4_hold_cases]
    wake_cases=['route-wake-absent','route-wake-mapped','route-wake-unknown']
    route_cases=['route-local','route-local-original','route-peer-unavailable','route-truncated-canonical','route-truncated-alternate','route-reconnect-alternate',*hls_route_cases,*mp4_slow_cases,*wake_cases]
    artwork_cases=["artwork-route-local", "artwork-route-truncated"]
    store_wake=['store-route-wake-absent','store-route-wake-mapped','store-route-wake-unknown']
    store_bad_body=['store-route-html','store-route-json-broken','store-route-json-empty','store-route-json-exhausted']
    store_cases=[*store_bad_body,*store_wake,'store-route-truncated','store-route-native','store-route-timeout','store-route-page','store-route-mapped',
                 'store-route-exhausted','store-route-rejected','store-route-wrong-id','store-route-empty']
    directed=artwork_cases+route_cases+poster_cases+demo_cases+['cached-static-fail','cached-static-ok','cached-static-missing','cached-pair-fail','publication-guards']+slot_cases+unavailable_cases+pair_cases+partial_missing_cases+['pair-no-poster']
    hero_cases=['hero-missing','hero-replaced','hero-foreign','hero-redirect','hero-gone','hero-denied',
                'cached-static-hero-gone','cached-static-hero-ok','hero-410','hero-legacy-redirect',
                'hero-foreign-background','hero-302-ok','hero-302-recover','hero-302-foreign']
    directed+=store_cases+['route-claim-refresh']+hero_cases
    replace_cases=['route-replace-auto','route-replace-manual','route-replace-hls','route-replace-other','route-replace-blocked']
    directed+=replace_cases
    if args.captured_page:cases.append('captured-anvil')
    if args.case:
        if len(set(args.case))!=len(args.case) or set(args.case)-set(cases+directed):raise ValueError('unknown or duplicate explicit case selection')
        cases=[case for case in cases+directed if case in args.case]
    for mode in cases:
        if args.case and mode not in args.case:continue
        fixture=Fixture(mode);base=fixture.server.RequestHandlerClass;requests=[];countries=[];video_routes=[]
        body=INIT+box(b'mdat',payload(570)[:128*1024])
        if mode in mp4_slow_cases:
            body=INIT+box(b'mdat',payload(570)*(1 if mode=='route-mp4-near-end' else 2))
        hls_bytes={'init.mp4':INIT,'part-a.m4s':payload(570,fragment=0),'part-b.m4s':payload(570,fragment=1)}
        if mode=='route-hls-slow':hls_bytes['part-a.m4s']*=2
        manifest=b'#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:1,\npart-a.m4s\n#EXTINF:1,\npart-b.m4s\n#EXT-X-ENDLIST\n'
        if mode in overlap_cases+return_cases or mode in ('route-hls-slow-sequence','route-hls-slow-final','route-hls-slow-both-passes'):
            hls_bytes={
                'init.mp4': INIT,
                **{f'part-{index}.m4s': payload(570,fragment=index) for index in range(10 if mode=='route-hls-slow-both-passes' else 7)},
            }
            manifest=(b'#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-MAP:URI="init.mp4"\n'+
                      b''.join(f'#EXTINF:1,\n{name}\n'.encode() for name in list(hls_bytes)[1:])+
                      b'#EXT-X-ENDLIST\n')
        route_observations=[]
        response_limits=[]
        header_starts=[]
        segment_intervals=[]
        loopback_transfers=[]
        artwork_path="/store_item_assets/steam/apps/570/hash/poster.jpg"
        old_background='/images/storepagebackground/app/570'
        hero_path='/store_item_assets/steam/apps/570/library_hero.jpg'
        foreign_path={'hero-legacy-redirect':'/steam/apps/730/library_hero.jpg',
                      'hero-foreign-background':'/images/storepagebackground/app/730',
                      'hero-302-foreign':'/store_item_assets/steam/apps/%37%33%30/library_hero.jpg'}.get(
                          mode,'/store_item_assets/steam/apps/730/library_hero.jpg')
        artwork_body=b"\xff\xd8\xff\xe0"+bytes(range(64))
        artwork_requests=[]
        store_requests=[]
        claim_progress=[]
        class Handler(base):
            def dispatch(self):
                parsed=urlparse(self.path);path=parsed.path;requests.append(path)
                if mode=='route-claim-refresh':
                    if path=='/api/appdetails':
                        app=parse_qs(parsed.query)['appids'][0]
                        if video_routes:
                            if not claim_progress:
                                claim_progress.append('retry')
                                return self.send_body(b'busy',status=503,kind='metadata')
                            snapshot=json.loads((args.out/mode/'config/game-media-download-progress.json').read_text(encoding='utf-8-sig'))
                            claim_progress.append(snapshot['active']['steam-'+app]['bytes'])
                        data={'steam_appid':int(app),'type':'game','name':'fixture','movies':[{'mp4':{
                            'max':f'https://video.akamai.steamstatic.com/store_trailers/{app}/preview.mp4'}}]}
                        return self.send_body(json.dumps({app:{'success':True,'data':data}}).encode(),kind='metadata')
                    if path.endswith('/preview.mp4'):
                        app=path.split('/')[2]
                        video_routes.append([app,self.headers.get('X-Fixture-Route')])
                        (args.out/mode/'fixture-system/drivers/etc/hosts').write_text('',encoding='ascii')
                        return self.send_body(payload(int(app)),kind='video')
                formal=HOST+'/store_trailers/570/preview.mp4'
                if mode in replace_cases:
                    if path=='/api/appdetails':
                        app=parse_qs(parsed.query)['appids'][0]
                        prefix='https://video.akamai.steamstatic.com/store_trailers/'+app+'/'
                        movies=[{'mp4':{'720':prefix+clip+'.mp4'}} for clip in ('old-selection','new-selection')]
                        if mode=='route-replace-hls':movies[0]={'hls_h264':prefix+'old.m3u8'}
                        data={'steam_appid':int(app),'type':'game','name':'Switch test','movies':movies}
                        return self.send_body(json.dumps({app:{'success':True,'data':data}}).encode(),kind='metadata')
                    if path.endswith('/old.m3u8'):
                        return self.send_body(manifest.replace(b'part-a.m4s',b'old-part.m4s'),kind='playlist')
                    if path.endswith('/init.mp4'):return self.send_body(INIT,kind='video')
                    if path.endswith('/part-b.m4s'):return self.send_body(hls_bytes['part-b.m4s'],kind='video')
                    if path.endswith(('/old-selection.mp4','/old-part.m4s')):
                        if mode=='route-replace-blocked':
                            data=payload(570)
                            self.send_response(200)
                            self.send_header('Content-Length',str(len(data)))
                            self.send_header('Connection','close')
                            self.end_headers()
                            self.wfile.flush()
                            fixture.second_sent_first=fixture.gate.wait(3)
                            self.wfile.write(data)
                            self.close_connection=True
                            return
                        return self.send_body(payload(570),delay=.065,extra={'ETag':'"old-choice"'},kind='video')
                    if path.endswith('/new-selection.mp4'):
                        if mode=='route-replace-blocked':
                            self.send_body(body,extra={'ETag':'"new-choice"'},kind='video')
                            fixture.gate.set()
                            return
                        return self.send_body(body,extra={'ETag':'"new-choice"'},kind='video')
                if mode in store_cases and (path=='/api/appdetails' or path.startswith('/app/')):
                    route='bypass' if self.headers.get('X-Fixture-Bypass')=='1' else self.headers.get('X-Fixture-Loopback')
                    store_requests.append([self.path,self.headers.get('X-Fixture-Route'),route])
                    if mode=='store-route-page' and path.startswith('/app/'):
                        page=('<video src="'+formal+'"></video>').encode()
                        return self.send_body(page,cut=9 if requests.count(path)==1 else None,kind='page')
                    if mode=='store-route-rejected':
                        return self.send_body(b'denied',status=400,kind='metadata')
                    if mode in store_bad_body and (len(store_requests)==1 or mode=='store-route-json-exhausted'):
                        bad={'store-route-json-broken':b'{"570":{"success":','store-route-json-empty':b'{}'}
                        return self.send_body(bad.get(mode,b'<html>upstream error</html>'),kind='metadata')
                    if mode in store_wake or mode=='store-route-exhausted' or (len(store_requests)==1 and mode in
                            ('store-route-truncated','store-route-native','store-route-timeout','store-route-empty')):
                        if mode=='store-route-empty':
                            return self.send_body(b'',kind='metadata')
                        return self.send_body(b'{"570":{"success":true}}',cut=8,
                                              delay=1.6 if mode=='store-route-timeout' else 0,kind='metadata')
                if mode in route_cases:
                    formal='https://video.akamai.steamstatic.com/store_trailers/570/preview.mp4?fixture=route'
                if mode in hls_route_cases:
                    formal='https://video.akamai.steamstatic.com/store_trailers/570/preview.m3u8'
                    prefix='/store_trailers/570/'
                    if path.startswith(prefix):
                        host=self.headers.get('X-Fixture-Route');name=path[len(prefix):]
                        route_observations.append([host,name])
                        if mode in playlist_cases:
                            header_starts.append(time.monotonic())
                            response_limits.append(self.headers.get('X-Fixture-Response-Ms'))
                            stall='part-a.m4s' if mode=='route-hls-playlist-segment' else 'preview.m3u8'
                            if name==stall and host=='video.st.dl.eccdnx.com':
                                time.sleep(8)
                        if name=='preview.m3u8':
                            if mode=='route-hls-invalid-manifest':
                                if host=='video.st.dl.eccdnx.com':
                                    return self.send_body(b'<html>temporary routing error</html>',kind='playlist')
                                if host=='video.akamai.steamstatic.com':
                                    return self.send_body(manifest.replace(b'#EXT-X-ENDLIST\n',b''),kind='playlist')
                            return self.send_body(manifest,kind='playlist')
                        if name in hls_bytes:
                            if mode in overlap_cases and name.startswith('part-'):
                                interval=[time.monotonic(),None]
                                segment_intervals.append(interval)
                                if mode=='route-hls-overlap-fallback' and name=='part-4.m4s' and host=='video.st.dl.eccdnx.com':
                                    interval[1]=time.monotonic()
                                    return self.send_body(b'busy',status=503,kind='video')
                                data=hls_bytes[name]
                                interrupted=mode=='route-hls-overlap-interrupted' and host=='video.st.dl.eccdnx.com'
                                if interrupted and name=='part-4.m4s':
                                    interval[1]=time.monotonic()
                                    return self.send_body(b'X'*len(data),kind='abandoned')
                                time.sleep(.15)
                                self.send_response(200)
                                self.send_header('Content-Length',str(len(data)))
                                self.send_header('Connection','close')
                                self.end_headers()
                                self.wfile.write(data[:131072])
                                self.wfile.flush()
                                time.sleep(.28)
                                interval[1]=time.monotonic()
                                if interrupted and name=='part-3.m4s':
                                    self.close_connection=True
                                    return
                                self.wfile.write(data[131072:])
                                self.close_connection=True
                                return
                            local_segment=host=='video.st.dl.eccdnx.com' and name=='part-a.m4s'
                            cut=16384 if local_segment and mode=='route-hls' else None
                            delay=.75 if local_segment and mode=='route-hls-slow' else 0
                            if mode=='route-hls-slow-sequence' and host=='video.st.dl.eccdnx.com' and name!='init.mp4':
                                delay=.15
                            if mode in return_cases and name.startswith('part-'):
                                if host!='video.st.dl.eccdnx.com':
                                    return self.send_body(b'unavailable',status=429 if mode.endswith('-429') else 503,kind='video')
                                if mode=='route-hls-direct-unavailable' and name in ('part-0.m4s','part-1.m4s'):
                                    delay=.15
                                if mode!='route-hls-direct-unavailable' and name=='part-2.m4s' and route_observations.count([host,name])==1:
                                    return self.send_body(b'unavailable',status=503,kind='video')
                            if (mode=='route-hls-slow-final' and name=='part-0.m4s' or mode=='route-hls-slow-both-passes' and name.startswith('part-')) and host!='video.fastly.steamstatic.com':
                                return self.send_body(b'temporary failure',status=503,kind='video')
                            if mode in ('route-hls-slow-final','route-hls-slow-both-passes') and host=='video.fastly.steamstatic.com':
                                delay=.15
                            return self.send_body(hls_bytes[name],extra={'ETag':'"hls-fixture"'},cut=cut,delay=delay,kind='video')
                if path=='/api/appdetails':
                    country=parse_qs(parsed.query).get('cc',[''])[0];countries.append(country)
                    if mode.endswith('-store-unavailable') or (mode=='demo-region-fallback' and country!='jp'):
                        return self.send_body(json.dumps({'570':{'success':False}}).encode(),kind='metadata-unavailable')
                    if mode=='slow-metadata':time.sleep(.8)
                    movies=[{'mp4':{'max':HOST+'/steam/apps/256972298/movie_max.mp4'}}] if mode=='legacy-metadata' else [{'mp4':{'max':formal}}] if mode in ['slow-bytes','slow-metadata','session'] or mode in directed else []
                    if mode.startswith('slot-static-') or mode in pair_cases:movies=[]
                    if mode=='store-route-page':movies=[]
                    if mode=='pair-no-video-poster-fails':movies=[]
                    data={'steam_appid':570,'type':'game','name':'verified fixture','background_raw':'' if mode in ['cached-static-missing','slot-dynamic-no-poster','pair-no-poster','pair-no-poster-video-fails'] else HOST+'/assets/570/poster.jpg','movies':movies}
                    if mode in artwork_cases:
                        data["background_raw"]="https://shared.akamai.steamstatic.com"+artwork_path+"?fixture=artwork"
                    if mode in poster_cases:
                        data['background']=HOST+'/assets/570/poster.jpg'
                        if mode=='poster-empty-raw':data['background_raw']=''
                        elif mode=='poster-unused-malformed-background':data['background']={'unused':'malformed optional field'}
                        elif mode=='poster-raw-priority':data['background']=HOST+'/assets/570/unselected.jpg'
                        elif mode=='poster-raw-absent':data.pop('background_raw')
                        else:data['background_raw']='';data['background']=''
                    if mode=='slot-dynamic-bad-poster':data['background_raw']={'unrelated':'malformed static metadata'}
                    if mode in hero_cases:
                        data['background_raw']=data['background']='https://store.akamai.steamstatic.com'+old_background+'?t=1234'
                        if mode.startswith('hero-foreign'):data['background_raw']='https://shared.steamstatic.com'+foreign_path
                    if mode.startswith('demo-'):
                        data['type']='music' if mode=='demo-music' else 'dlc' if mode=='demo-dlc' else 'demo'
                        data['fullgame']={'appid':'730','name':'unrelated full game'}
                        if mode=='demo-static':data['movies']=[]
                        if mode=='demo-mismatched-id':data['steam_appid']=730
                    if mode.endswith('-not-game'):data['type']='music'
                    if mode=='store-route-wrong-id':data['steam_appid']=730
                    return self.send_body(json.dumps({'570':{'success':True,'data':data}}).encode(),kind='metadata')
                if mode in hero_cases:
                    if path==old_background:
                        if mode=='hero-replaced':return self.send_body(artwork_body,kind='static')
                        return self.send_body(b'missing',status={'hero-denied':403,'hero-410':410}.get(mode,404),kind='static')
                    if path==hero_path:
                        host=self.headers.get('X-Fixture-Route')
                        artwork_requests.append(host)
                        if mode=='hero-302-recover' and host=='shared.st.dl.eccdnx.com':
                            return self.send_body(b'alias missing',status=404,kind='static')
                        if mode in ('hero-redirect','hero-legacy-redirect','hero-302-foreign'):
                            return self.send_body(b'',status=302,extra={'Location':'https://shared.steamstatic.com'+foreign_path},kind='static')
                        if mode.endswith('-gone'):return self.send_body(b'missing',status=404,kind='static')
                        return self.send_body(artwork_body,kind='static')
                    if path==foreign_path:return self.send_body(artwork_body+b'foreign',kind='static')
                if path=='/assets/570/poster.jpg' and mode in ['cached-static-fail','cached-pair-fail','pair-no-video-poster-fails']:
                    return self.send_body(b'owned unavailable poster',status=404,kind='poster-failure')
                if mode in artwork_cases and path==artwork_path:
                    host=self.headers.get('X-Fixture-Route')
                    artwork_requests.append([host,parsed.query,self.headers.get('X-Fixture-Loopback')])
                    cut=8 if mode=='artwork-route-truncated' and host=='shared.st.dl.eccdnx.com' else None
                    return self.send_body(artwork_body,cut=cut,extra={'ETag':'"poster-fixture"'},kind='static')
                if path.startswith('/app/'):
                    if mode=='slot-static-page-fails' or mode in pair_cases:return self.send_body(b'video page unavailable',status=404,kind='page-failure')
                    if mode=='demo-static':return self.send_body(b'<html>no demo trailers</html>',kind='page')
                    if mode=='slot-static-no-videos':return self.send_body(b'<html>no trailers</html>',kind='page')
                    if mode=='pair-no-video-poster-fails':return self.send_body(b'<html>no trailers</html>',kind='page')
                    url=HOST+{'same-game-formal':'/store_trailers/570/preview.mp4','same-game-extras':'/store_item_assets/steam/apps/570/extras/loop.mp4','different-game-trailer':'/store_trailers/730/preview.mp4','different-game-extras':'/store_item_assets/steam/apps/730/extras/loop.mp4','encoded-extras':'/store_item_assets/steam/apps/570/%65xtras/loop.mp4','quoted-formal':'/store_trailers/570/preview.mp4'}[mode] if mode!='captured-anvil' else ''
                    html=args.captured_page.read_text(encoding='utf-8-sig') if mode=='captured-anvil' else ('{&quot;hlsManifest&quot;:&quot;'+url+'&quot;}') if mode=='quoted-formal' else '<video src="'+url+'"></video>'
                    return self.send_body(html.encode(),kind='page')
                if path.endswith('preview.mp4') or path.endswith('movie_max.mp4') or path.endswith('loop.mp4'):
                    if mode in route_cases:
                        host=self.headers.get('X-Fixture-Route');video_routes.append([host, parsed.query])
                        if mode in wake_cases:
                            return self.send_body(b'unavailable',status=503,kind='video-unavailable')
                        if self.headers.get('X-Fixture-Loopback')=='1':loopback_transfers.append(host)
                        if mode=='route-local' and self.headers.get('X-Fixture-Pinned-Loopback')!='1':
                            return self.send_body(b'expected explicit loopback address',status=400,kind='video-route-mismatch')
                        if mode in mp4_hold_cases:
                            slow='video.akamai.steamstatic.com' if mode=='route-mp4-keep-native' else 'video.st.dl.eccdnx.com'
                            if host==slow:
                                return self.send_body(body,delay=.15,extra={'ETag':'"steady"'},kind='video')
                            if mode=='route-mp4-switch-fast' and host=='video.fastly.steamstatic.com':
                                return self.send_body(body,extra={'ETag':'"fast"'},kind='video')
                            if mode=='route-mp4-keep-mismatch':
                                return self.send_body(body[:256]+b'X'+body[257:],kind='video')
                            return self.send_body(b'unavailable',status=429 if mode.endswith('-limit') else 503,kind='video')
                        if mode in mp4_slow_cases:
                            if host=='video.fastly.steamstatic.com':
                                if mode in ('route-mp4-late-302','route-mp4-removed-302'):
                                    hosts=args.out/mode/'fixture-system/drivers/etc/hosts'
                                    hosts.write_text('127.0.0.1 video.st.dl.eccdnx.com\n' if mode=='route-mp4-late-302' else '',encoding='ascii')
                                return self.send_body(body,delay=.15,extra={'ETag':'"slow-alternate"'},kind='video')
                            if len(video_routes)<=2 or mode=='route-mp4-slow-both':
                                return self.send_body(b'unavailable',status=503,kind='video-unavailable')
                            if mode=='route-mp4-wrong-content':
                                return self.send_body(body[:256]+b'X'+body[257:],kind='video')
                            return self.send_body(body,extra={'ETag':'"recovered-local"'},kind='video')
                        if host=='video.st.dl.eccdnx.com' and mode!='route-local':
                            return self.send_body(body,extra={'ETag':'"bound-video"'},cut=16384,kind='video-truncated')
                        direct_failure=host=='video.akamai.steamstatic.com' and mode in ('route-truncated-alternate','route-reconnect-alternate')
                        first_alternate_failure=host=='video.fastly.steamstatic.com' and mode=='route-reconnect-alternate' and len(video_routes)==3
                        if direct_failure or first_alternate_failure:
                            return self.send_body(b'unavailable',status=503,kind='video-unavailable')
                    if mode=='pair-no-poster-video-fails':return self.send_body(b'video unavailable',status=404,kind='video-failure')
                    return self.send_body(body,extra={'ETag':'"bound-video"'},delay=.15 if mode=='slow-bytes' else .3 if mode=='session' else 0,kind='video')
                return super().dispatch()
        fixture.server.RequestHandlerClass=Handler;fixture.start();started=time.monotonic()
        try:
            timeout=75 if mode=='route-hls-slow-both-passes' else 45 if mode in hls_route_cases+mp4_slow_cases else 20
            p=subprocess.run([str(args.exe.resolve()),str((args.out/mode).resolve()),str(fixture.server.server_port),mode],capture_output=True,creationflags=subprocess.CREATE_NO_WINDOW,timeout=timeout)
            if p.returncode:raise RuntimeError(p.stderr.decode(errors='replace'))
            value=json.loads(p.stdout)
        finally:fixture.close()
        checks=[]
        def check(ok,label):checks.append({'ok':bool(ok),'label':label})
        if mode in replace_cases:
            other=mode in ('route-replace-other','route-replace-blocked')
            if mode=='route-replace-blocked':
                check(fixture.second_sent_first,'second video fully sent before first body released')
            job=value['jobs']['steam-570']
            entry=value['other' if other else 'entry']
            asset=entry.get('assets',{}).get('dynamic',{})
            video=args.out/mode/'artwork/video'/(asset.get('id','missing')+'.mp4')
            old=['old.m3u8','init.mp4','old-part.m4s'] if mode=='route-replace-hls' else ['old-selection.mp4']
            expected=['/api/appdetails']+['/store_trailers/570/'+name for name in old]
            expected+=['/api/appdetails','/store_trailers/'+('730' if other else '570')+'/new-selection.mp4']
            check(requests==expected,'no extra fetch or retry of old segments')
            if other:
                first=value['entry']['assets']['dynamic']
                original=args.out/mode/'artwork/video'/(first['id']+'.mp4')
                check(original.read_bytes()==payload(570) and value['jobs']['steam-730']['state']=='done',
                      'selection in another game preserves both jobs')
                first_transfer=job['lastNetworkObservation']
                added=value['jobs']['steam-730']
                second_start=added['lastNetworkObservation']['taskStartedAt']
                check(0<=second_start-added['addedAt']<2500 and
                      second_start<first_transfer['taskStartedAt']+first_transfer['elapsedMs'],
                      'an appended video starts while the original slow transfer is still active')
            else:
                check(0<value['oldBytes']<len(payload(570))//2 and 0<value['replacementMs']<2500,
                      'superseded video stops before consuming half of the throttled response')
            check(not list((args.out/mode/'cache/jobs/game-media').glob('*.part*')),'no superseded partial video left in staging')
            check(job['state']=='done' and job['attempts']==0 and not job['lastError'] and
                  value['state']['manualUntil']==0 and value['state']['activeCount']==0,'no retry debt or manual owner left')
            check(video.is_file() and video.read_bytes()==body and entry['selectedVideo']['selectionToken']=='new-selection',
                  'only the newly chosen video owns the published bytes')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'requests':requests,
                    'oldBytes':value['oldBytes'],'replacementMs':value['replacementMs']}
            reports.append(report)
            print(json.dumps(report),flush=True)
            continue
        if mode in hero_cases:
            cached=mode.startswith('cached-static-')
            entry=value['entry'];job=value['jobs']['steam-570']
            success=mode in ('hero-missing','hero-replaced','cached-static-hero-ok','hero-410','hero-302-ok','hero-302-recover')
            if mode.startswith('hero-foreign') or mode in ('hero-redirect','hero-legacy-redirect','hero-302-foreign'):
                check(job.get('lastError')=='media-source-identity-mismatch' and foreign_path not in requests,
                      'foreign AppID refused before request, including redirected art')
            check(requests.count(old_background)==(0 if mode.startswith('hero-foreign') else 1),'no duplicate request for identical background fields')
            expected=[] if mode.startswith('hero-foreign') or mode in ('hero-denied','hero-replaced') else ['shared.steamstatic.com']
            if mode.startswith('hero-302-'):
                expected=['shared.st.dl.eccdnx.com']+(['shared.steamstatic.com'] if mode=='hero-302-recover' else [])
            check(artwork_requests==expected,'one same-game hero per route, 302 first, only after an absent background')
            check(entry.get('dynamicReady') and requests.count('/store_trailers/570/preview.mp4')==(0 if cached else 1),
                  'static recovery does not suppress or repeat video work')
            if success:
                asset=entry.get('assets',{}).get('static',{})
                file=args.out/mode/'artwork/video'/(asset.get('id','missing')+'.'+asset.get('extension','missing'))
                check(file.is_file() and file.read_bytes()==artwork_body and job['state']=='done' and not job.get('lastError'),
                      'recovered exact static bytes settle in one job')
            else:
                check(job['state']!='done' and job.get('lastError'),'failed or foreign image cannot be reported as success')
                check(entry.get('assets',{}).get('static')==value['originalEntry'].get('assets',{}).get('static'),
                      'never replace an existing image on failure')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'requests':requests,'artworkRequests':artwork_requests,'error':job.get('lastError')}
            reports.append(report)
            print(json.dumps({'case':mode,'ok':report['ok'],'requests':requests,'failed':[c['label'] for c in checks if not c['ok']]}),flush=True)
            continue
        if mode=='route-claim-refresh':
            check(value['afterRepeatedInventory']['parallelSlots']==1,'one worker lane handles both jobs')
            check([r[1] for r in video_routes]==['video.st.dl.eccdnx.com','video.akamai.steamstatic.com'],
                  'second claim drops removed 302 video alias')
            check(sorted(r[0] for r in video_routes)==['570','730'],'two distinct game IDs served once each')
            first,last=[value['jobs']['steam-'+r[0]] for r in video_routes]
            a,b=[job['lastNetworkObservation'] for job in (first,last)]
            check(a['taskStartedAt']<b['taskStartedAt'] and first['state']==last['state']=='done','claims are ordered and complete')
            check(a['routes']['storeLocal']['lastWin32']==12002 and a['routes']['videoLocal']['requests']==1,
                  'first job records its local timeout and video route')
            check(set(b['routes'])=={'storeNative','videoNative'} and all(
                  r['requests']==(2 if k=='storeNative' else 1) and 'lastWin32' not in r for k,r in b['routes'].items()),
                  'second job has only its own requests and errors')
            check(claim_progress==['retry',0],'metadata retry starts with zero bytes for the new claim')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'videoRoutes':video_routes,'progress':claim_progress}
            reports.append(report)
            print(json.dumps(report),flush=True)
            continue
        if mode in store_cases+artwork_cases+route_cases:
            stored=json.loads((args.out/mode/'config/game-media-downloads.json').read_text(encoding='utf-8-sig'))
            metrics=stored['jobs']['steam-570'].get('lastNetworkObservation',{})
            routes=metrics.get('routes',{})
            unopened=3 if mode=='route-hls-direct-unavailable' else 0
            check(routes and sum(r['requests'] for r in routes.values())==len(requests)+unopened,
                  'one observation per request including failed direct DNS attempts')
            def expected_peers(name,requests):
                if unopened and name in ('videoNative','videoAlternate'):return 0
                if mode in ('route-peer-unavailable','route-hls-unconfirmed-peer','route-wake-absent','route-wake-unknown',
                            'store-route-wake-absent','store-route-wake-unknown','route-hls-playlist-unknown'):return 0
                if mode in ('route-hls-overlap-interrupted','route-hls-playlist-dual','route-hls-playlist-segment') and name=='videoLocal':return requests-1
                return requests
            check(routes and all(r['loopbackPeers']==expected_peers(name,r['requests'])
                                 and r['otherPeers']==0 for name,r in routes.items()),
                  'observed loopback is independent of planned route; missing connection info stays unknown')
            stages=metrics.get('videoStageAtMs',{})
            order=('start','transfer','assembly','validation','publication','committed')
            offsets=[stages[k] for k in order if k in stages]
            check(set(metrics)-{'videoStageAtMs'}=={'taskStartedAt','elapsedMs','routes'} and
                  ('videoStageAtMs' not in metrics or ('start' in stages and set(stages)<=set(order) and
                   all(type(v) is int and 0<=v<=metrics['elapsedMs'] for v in offsets) and offsets==sorted(offsets))) and
                  set(routes)<={'storeLocal','storeNative','artLocal','artNative','videoLocal','videoNative','videoAlternate','probe'}
                  and all(type(v) in (int,bool) for r in routes.values() for v in r.values()),
                  'bounded numeric observation with no raw request data')
            if mode=='route-local' or (mode in hls_route_cases and value['entry'].get('dynamicReady')):
                expected_stages=set(order)
                if mode=='route-local':expected_stages.remove('assembly')
                check(set(stages)==expected_stages,'completed video reports only the stages actually reached')
            if mode in store_wake+wake_cases:
                stopped=stored['jobs']['steam-570']
                cache=json.loads((args.out/mode/'config/game-media.json').read_text(encoding='utf-8-sig'))['entries']['steam-570']
                check(stopped['retryAt']==0 and cache['retryAt']>0 and
                      (('loopbackCacheDueAt' not in stopped) if mode.endswith('-mapped') else
                       stopped.get('loopbackCacheDueAt')==cache['retryAt']),
                      'only a stopped recovery candidate carries the exact cache deadline without scheduling a retry')
            if mode=='store-route-mapped':
                check(routes['storeLocal']['lastWin32']==12002 and routes['storeNative']['readBytes']>0,
                      'read timeout and successful recovery belong to separate routes')
            if mode=='route-local':
                check(routes['videoLocal']['readBytes']==len(body) and routes['artNative']['readBytes']==68,
                      'poster and video bytes accounted separately')
            if mode in mp4_hold_cases:
                probe=routes.get('probe',{})
                switched=mode=='route-mp4-switch-fast'
                slow='videoNative' if mode=='route-mp4-keep-native' else 'videoLocal'
                check(probe.get('accepted')==switched and probe.get('firstAtMs',0)>=8000,
                      'only a faster verified MP4 can displace the live response')
                check(probe.get('readBytes')==len(body) and routes[slow]['readBytes']<len(body)//2
                      if switched else routes.get(slow,{}).get('readBytes')==len(body),
                      'keep original bytes unless a matching fast replacement was accepted')
            elif mode in mp4_slow_cases:
                if mode in ('route-mp4-near-end','route-mp4-removed-302'):
                    check('probe' not in routes,'no probe after accelerator removal or near completion')
                else:
                    accepted=mode in ('route-mp4-slow-final','route-mp4-late-302')
                    check(routes['probe']['accepted']==accepted and routes['probe']['firstAtMs']>=8000
                          and (routes['probe']['readBytes']==len(body) if accepted else routes['videoAlternate']['readBytes']==len(body)),
                          'slow route and 302 recovery reflect the actual accepted body')
        if mode in store_cases:
            api='/api/appdetails?appids=570&l=english&cc=us'
            page='/app/570/?l=english'
            local=lambda path:[path,'steamstore-a.akamaihd.net','1']
            native=lambda path:[path,'store.steampowered.com',None]
            expected=[local(api),native(api)]
            if mode in ('store-route-native','store-route-wake-absent','store-route-wake-unknown'):expected=[native(api),native(api)]
            if mode=='store-route-mapped':expected=[[api,'store.steampowered.com','1'],[api,'store.steampowered.com','bypass']]
            if mode=='store-route-page':expected=[local(api),local(page),native(page)]
            if mode in ('store-route-wrong-id','store-route-rejected'):expected=[local(api)]
            failed=mode in store_wake or mode in ('store-route-exhausted','store-route-rejected','store-route-wrong-id','store-route-json-exhausted')
            check(store_requests==expected,'bounded retry on a fresh route; AppID, query and storefront unchanged')
            entry=value['entry'];job=value['jobs']['steam-570']
            if failed:
                check(not entry.get('dynamicReady') and not entry.get('staticReady') and requests==[r[0].split('?')[0] for r in store_requests],
                      'no publication or download after terminal or exhausted metadata failure')
                check(job.get('lastError') and job['state']!='done','failure stays visible to the queue')
                if mode=='store-route-json-exhausted':
                    check(job.get('lastError')=='media-network-store-metadata-invalid',
                          'invalid documents remain retryable without exposing provider content')
                if mode in store_wake:
                    wait=mode=='store-route-wake-absent'
                    check(job['state']=='unavailable' and job['attempts']==3 and not job.get('waitForVideoAlias'),
                          'store-only failure does not wait for video access')
                    check(bool(job.get('waitForStoreAlias'))==wait and bool(value['state'].get('waitingStoreAlias'))==wait,
                          'only confirmed absence permits a store mapping retry')
                    check(bool(job.get('storeLoopbackRetry'))==bool(job.get('loopbackRetryAfter'))==(mode!='store-route-wake-mapped'),
                          'a matching store recovery receipt is needed without evidence of a previous local transfer')
            else:
                check(job.get('state')=='done' and not job.get('attempts') and not job.get('lastError'),'no queue debt on recovery')
                asset=entry.get('assets',{}).get('dynamic',{})
                video=args.out/mode/'artwork/video'/(asset.get('id','missing')+'.'+asset.get('extension','missing'))
                check(entry.get('staticReady') and video.is_file() and video.read_bytes()==body,'complete poster and exact expected video')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'storeRequests':store_requests,
                    'lastError':job.get('lastError'),'elapsedMs':value['elapsedMs']}
            reports.append(report)
            print(json.dumps(report),flush=True)
            continue
        if mode in wake_cases:
            job=stored['jobs']['steam-570']
            watch=mode=='route-wake-absent'
            endpoints=(['video.st.dl.eccdnx.com'] if mode=='route-wake-mapped' else [])+[
                'video.akamai.steamstatic.com','video.fastly.steamstatic.com','video.fastly.steamstatic.com']
            check(video_routes==[[host,'fixture=route'] for host in endpoints],'all configured routes exhausted in order')
            check(job['state']=='unavailable' and job['lastError']=='media-http-503' and job['attempts']==3,
                  'transfer failure exhausted the original automatic recovery window')
            check(bool(job.get('waitForVideoAlias'))==watch and bool(value['state'].get('waitingVideoAlias'))==watch,
                  'only a known absent local alias can authorize a mapping-change retry')
            check(bool(job.get('loopbackRetryAfter'))==(mode!='route-wake-mapped'),
                  'a confirmed loopback failure is not a missing-route receipt')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'videoRoutes':video_routes}
            reports.append(report)
            print(json.dumps(report),flush=True)
            continue
        if mode in route_cases:
            expected=['video.st.dl.eccdnx.com']
            if mode!='route-local':expected.append('video.akamai.steamstatic.com')
            if mode in ('route-truncated-alternate','route-reconnect-alternate'):expected.append('video.fastly.steamstatic.com')
            if mode=='route-reconnect-alternate':expected.append('video.fastly.steamstatic.com')
            if mode in overlap_cases:
                local='video.st.dl.eccdnx.com';direct='video.akamai.steamstatic.com'
                expected_parts=[[local,'preview.m3u8'],[local,'init.mp4']]
                for i in range(7):
                    if i==3 and mode=='route-hls-overlap-interrupted':
                        expected_parts.extend([[local,'part-3.m4s'],[local,'part-4.m4s']])
                    if i>=3 and mode=='route-hls-overlap-interrupted':
                        expected_parts.append([direct,f'part-{i}.m4s'])
                        continue
                    if i==4 and mode=='route-hls-overlap-fallback':expected_parts.append([local,'part-4.m4s'])
                    expected_parts.append([local if i<4 or mode in ('route-hls-overlap','route-hls-last','route-hls-unconfirmed-peer') else direct,f'part-{i}.m4s'])
                check(route_observations==expected_parts,'only a failed segment can be reissued, preserving route order')
                check(all(end is not None for _,end in segment_intervals),'all segment responses settled')
                events=sorted((t,d) for start,end in segment_intervals for t,d in [(start,1),(end,-1)] if t is not None)
                peak=live=0
                for _,delta in events:
                    live+=delta;peak=max(peak,live)
                stats=routes['videoLocal']
                if mode=='route-hls-unconfirmed-peer':
                    check(peak==1 and live==0 and 'aheadSent' not in stats,'unconfirmed peer stays serial')
                else:
                    check(peak==2 and live==0,'two concurrent responses at most, with real overlap')
                    if mode=='route-hls-last':
                        check(value['state']['parallelSlots']==2 and value['jobs']['steam-730']['state']=='done',
                              'last video still belongs to a two-slot batch')
                    check(stats.get('aheadSent')==(5 if mode in ('route-hls-overlap','route-hls-last') else 3) and
                          stats['aheadReceived']==stats['aheadSent']-(mode=='route-hls-overlap-interrupted'),
                          'only one outstanding GET, none after public fallback')
            elif mode in mp4_hold_cases:
                expected=['video.st.dl.eccdnx.com','video.akamai.steamstatic.com']
                if mode!='route-mp4-keep-limit':expected.append('video.fastly.steamstatic.com')
                check(video_routes==[[host,'fixture=route'] for host in expected],
                      'one attempt per route, with no restart or hop after 429')
                if mode=='route-mp4-switch-fast':
                    check(value['elapsedMs']<16000,'fast alternate beats the original slow link')
            elif mode in mp4_slow_cases:
                first=['video.st.dl.eccdnx.com','video.akamai.steamstatic.com','video.fastly.steamstatic.com']
                second=[] if mode=='route-mp4-near-end' else first[:1]
                if mode=='route-mp4-late-302':first=first[1:]
                if mode=='route-mp4-removed-302':second=[]
                check(video_routes==[[host,'fixture=route'] for host in first+second],
                      'one bounded second pass for slow MP4, no restart near completion')
                if mode in ('route-mp4-slow-final','route-mp4-late-302'):
                    check(8000<=value['elapsedMs']<16000,'recover before the slow final route could finish')
                elif mode!='route-mp4-near-end':
                    check(value['elapsedMs']<25000,'failed 302 probe preserves the live response without restarting')
            elif mode in return_cases:
                local='video.st.dl.eccdnx.com';direct='video.akamai.steamstatic.com';alternate='video.fastly.steamstatic.com'
                expected_parts=[[local,name] for name in ('preview.m3u8','init.mp4','part-0.m4s','part-1.m4s')]
                if mode=='route-hls-direct-unavailable':
                    check(routes.get('videoNative',{}).get('requests')==1 and routes.get('videoAlternate',{}).get('requests')==2,
                          'only one direct pass and one bounded reconnect')
                else:
                    expected_parts+=[[local,'part-2.m4s'],[direct,'part-2.m4s']]
                    if mode.endswith('-503'):expected_parts+=[[alternate,'part-2.m4s']]*2
                if not mode.endswith('-429'):
                    expected_parts+=[[local,f'part-{index}.m4s'] for index in range(2,7)]
                check(route_observations==expected_parts,'restore a confirmed local route without restarting completed segments or bypassing limits')
            elif mode in ('route-hls','route-hls-slow'):
                local='video.st.dl.eccdnx.com';direct='video.akamai.steamstatic.com'
                check(route_observations==[[local,'preview.m3u8'],[local,'init.mp4'],[local,'part-a.m4s'],
                                           [direct,'part-a.m4s'],[direct,'part-b.m4s']],
                      'only the failed segment is retried and subsequent segments stay on the working route')
                if mode=='route-hls-slow':
                    check(8000<=value['elapsedMs']<20000,'slow large response switches after the new observation floor and before the old 20-second floor')
            elif mode=='route-hls-slow-sequence':
                local='video.st.dl.eccdnx.com';direct='video.akamai.steamstatic.com'
                check(route_observations==[[local,'preview.m3u8'],[local,'init.mp4']]+
                      [[local if index<2 else direct,f'part-{index}.m4s'] for index in range(7)],
                      'multiple slow responses switch the next segment without refetching completed fragments')
            elif mode=='route-hls-slow-final':
                local='video.st.dl.eccdnx.com';direct='video.akamai.steamstatic.com';alternate='video.fastly.steamstatic.com'
                check(route_observations==[[local,'preview.m3u8'],[local,'init.mp4'],[local,'part-0.m4s'],[direct,'part-0.m4s']]+
                      [[alternate if index<2 else local,f'part-{index}.m4s'] for index in range(7)],
                      'slow final CDN rechecks the recovered 302 route once and keeps completed fragments')
            elif mode=='route-hls-slow-both-passes':
                local='video.st.dl.eccdnx.com';direct='video.akamai.steamstatic.com';alternate='video.fastly.steamstatic.com'
                expected_parts=[]
                for index in range(10):
                    name=f'part-{index}.m4s'
                    if index in (0,2):
                        expected_parts.extend([[local,name],[direct,name]])
                    expected_parts.append([alternate,name])
                check(route_observations==[[local,'preview.m3u8'],[local,'init.mp4']]+expected_parts,
                      'when both passes are slow, completed segments stay on disk and the route order is not restarted again')
            elif mode in playlist_cases:
                dual=not mode.endswith('-single')
                segment=mode.endswith('-segment')
                alias='video.st.dl.eccdnx.com'
                working='video.akamai.steamstatic.com' if dual else alias
                expected_parts=([[alias,'preview.m3u8']] if dual else [])+[
                    [working,name] for name in ('preview.m3u8','init.mp4','part-a.m4s','part-b.m4s')]
                if segment:
                    expected_parts=[[alias,'preview.m3u8'],[alias,'init.mp4'],[alias,'part-a.m4s'],
                                    [working,'part-a.m4s'],[working,'part-b.m4s']]
                check(route_observations==expected_parts and set(routes)-{'storeNative','artNative'}=={'videoLocal'},
                      'keep the request on 302 and switch only when a second mapping exists')
                limits=['1800']*3+['15000']*2 if segment else (['1800'] if dual else [])+['15000']*4
                check(response_limits==limits,'short header deadline only on the first of two local HLS routes')
                check((value['elapsedMs']<7900 and routes['videoLocal'].get('lastWin32')==12002)
                      if dual else value['elapsedMs']>=8000,
                      'actual WinHTTP header stall fails over early or waits on sole local mapping')
                old=stored['jobs']['steam-730']
                confirmed=mode!='route-hls-playlist-unknown'
                check(stored.get('manualTargets')==['steam-570'] and stored['manualUntil']==0 and
                      not any('/730/' in path for path in requests),'original manual scope is retired without widening')
                if confirmed:
                    check(old['state']=='pending' and old['attempts']==2 and old.get('loopbackRetryAfter')==0 and
                          value['state']['nextDueAt']==0,'successful local download wakes the stopped game')
                else:
                    check(old['state']=='unavailable' and old['attempts']==3 and old.get('loopbackRetryAfter',0)>0 and
                          value['state']['nextDueAt']==-1,'unconfirmed replay cannot wake a stopped game')
                check(routes['videoLocal'].get('recoveredAliasTimeouts',0)==int(dual and confirmed),
                      'only the matching local response accounts for the missing header, exactly once')
            elif mode=='route-hls-invalid-manifest':
                local='video.st.dl.eccdnx.com';direct='video.akamai.steamstatic.com';alternate='video.fastly.steamstatic.com'
                check(route_observations==[[local,'preview.m3u8'],[direct,'preview.m3u8'],[alternate,'preview.m3u8'],
                                           [alternate,'init.mp4'],[alternate,'part-a.m4s'],[alternate,'part-b.m4s']],
                      'HTTP 200 with an error page or incomplete HLS switches route before fetching any segments')
            else:
                check(video_routes==[[host,'fixture=route'] for host in expected],'route order and exact URL query')
            if mode=='route-local-original':
                check(loopback_transfers==expected,'truncated dedicated 302 alias falls back to the mapped original before public DNS')
            entry=value['entry'];job=value['jobs']['steam-570'];asset=entry.get('assets',{}).get('dynamic',{})
            file=args.out/mode/'artwork/video'/(asset.get('id','missing')+'.'+asset.get('extension','missing'))
            if mode=='route-hls-direct-429':
                check(job.get('lastError')=='media-http-429' and not entry.get('dynamicReady'),'rate limit stays with the queue')
            else:
                check(value['workerCode']==0 and job.get('state')=='done' and not job.get('lastError'),'one worker completes the original job')
                expected_body=b''.join(hls_bytes.values()) if mode in hls_route_cases else body
                check(file.is_file() and file.read_bytes()==expected_body,'only exact complete video bytes are published')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'requests':requests,'elapsedMs':value['elapsedMs'],'videoRoutes':route_observations if mode in hls_route_cases else video_routes}
            if mode in playlist_cases:
                report['arrivalMs']=[round((stamp-header_starts[0])*1000) for stamp in header_starts]
                report['headerTimeoutMs']=response_limits
            reports.append(report)
            print(json.dumps(report),flush=True)
            if not report['ok']:break
            continue
        if mode in artwork_cases:
            expected=[['shared.st.dl.eccdnx.com','fixture=artwork','1']]
            if mode=='artwork-route-truncated':
                expected.append(['shared.akamai.steamstatic.com','fixture=artwork','1'])
            check(artwork_requests==expected,'dedicated 302 artwork alias wins, with canonical loopback recovery on truncation')
            entry=value['entry'];job=value['jobs']['steam-570'];asset=entry.get('assets',{}).get('static',{})
            file=args.out/mode/'artwork/video'/(asset.get('id','missing')+'.'+asset.get('extension','missing'))
            check(file.is_file() and file.read_bytes()==artwork_body,'only the complete poster is published')
            check(entry.get('staticReady') and entry.get('dynamicReady') and job.get('state')=='done','both slots finish in the same job')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'artworkRequests':artwork_requests}
            reports.append(report)
            print(json.dumps(report),flush=True)
            if not report['ok']:break
            continue
        if mode in poster_cases:
            entry=value['entry'];job=value['jobs']['steam-570'];missing=mode=='poster-both-empty'
            check(value['workerCode']==0,'poster metadata fallback stays in the original Worker')
            check(bool(entry.get('staticReady'))==(not missing),'poster field preference preserves available static media')
            check(entry.get('dynamicReady'),'poster fields cannot prevent offered video publication')
            check(job.get('state')=='done' and not job.get('lastError') and not job.get('attempts'),'poster field choice does not create error debt or false failure')
            check(not entry.get('error') and not entry.get('refreshRequested'),'poster settlement leaves no stranded refresh or Store error')
            check(requests.count('/api/appdetails')==1 and requests.count('/assets/570/poster.jpg')==(0 if missing else 1),'one exact poster source follows one metadata read')
            check(not any(path.endswith('unselected.jpg') or path.startswith('/app/') for path in requests),'unused background and unnecessary fallback pages are never requested')
            check(bool(entry.get('staticUnavailableUntil'))==missing,'only genuinely absent poster gets a bounded unavailable result')
            check(not value['state'].get('activeCount') and not value['state'].get('workerPid'),'poster result releases every active lane')
            if not missing:
                asset=entry.get('assets',{}).get('static',{});file=args.out/mode/'artwork/video'/(asset.get('id','missing')+'.'+asset.get('extension','missing'))
                check(file.is_file() and hashlib.sha256(file.read_bytes()).digest()==hashlib.sha256(b'\xff\xd8\xff\xe0'+b'\0'*64).digest(),'poster fallback publishes exact declared response bytes')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'elapsedMs':value['elapsedMs'],'requests':requests,'rawResult':str((args.out/mode/'result.json').resolve())};reports.append(report)
            print(json.dumps({'case':mode,'ok':report['ok'],'failed':[c['label'] for c in checks if not c['ok']]}),flush=True)
            if not report['ok']:break
            continue
        if mode in demo_cases:
            entry=value['entry'];job=value['jobs']['steam-570'];blocked=mode in ['demo-music','demo-dlc'];mismatch=mode=='demo-mismatched-id'
            check(value['workerCode']==0,'demo metadata settles through original Worker')
            expected_countries=['us','cn','jp'] if mode=='demo-region-fallback' else ['us']
            check(requests.count('/api/appdetails')==len(expected_countries) and countries==expected_countries,'only the expected ordered storefront queries are made')
            check(not value['state'].get('activeCount') and not value['state'].get('workerPid'),'demo result returns every owned active lane')
            if mismatch or blocked:
                check(not entry.get('staticReady') and not entry.get('dynamicReady'),'foreign or non-game metadata publishes no media')
                check(requests==['/api/appdetails'],'foreign and unsupported types launch no asset or parent-game request')
                check(job.get('lastError')==('media-identity-unconfirmed' if mismatch else 'not-game-or-no-video'),'AppID refusal and unsupported type remain distinct')
                check(job.get('attempts')==(1 if mismatch else 0),'metadata mismatch spends original failure attempt only')
            else:
                pair=mode!='demo-static'
                check(entry.get('staticReady') and bool(entry.get('dynamicReady'))==pair,'playable demo retains its poster and offered trailer')
                check(job.get('lastError')==('' if pair else 'no-dynamic-video'),'demo absence applies only to the unavailable video')
                check(not entry.get('error') and not job.get('attempts'),'playable demo does not consume failed-transfer debt')
                check(requests.count('/assets/570/poster.jpg')==1 and not any('/730' in path for path in requests),'demo assets retain the exact demo AppID rather than fullgame parent')
                asset=entry.get('assets',{}).get('static',{});file=args.out/mode/'artwork/video'/(asset.get('id','missing')+'.'+asset.get('extension','missing'))
                check(file.is_file() and hashlib.sha256(file.read_bytes()).digest()==hashlib.sha256(b'\xff\xd8\xff\xe0'+b'\0'*64).digest(),'published demo poster bytes equal the declared owned response')
                if pair:
                    asset=entry.get('assets',{}).get('dynamic',{});file=args.out/mode/'artwork/video'/(asset.get('id','missing')+'.'+asset.get('extension','missing'))
                    check(file.is_file() and hashlib.sha256(file.read_bytes()).digest()==hashlib.sha256(body).digest(),'published demo trailer bytes equal the exact response')
                else:check(entry.get('videoUnavailableUntil',0)>0 and not entry.get('staticUnavailableUntil'),'no-video demo leaves its usable poster available')
                if mode=='demo-manual-retry':
                    prior=json.loads((args.out/mode/'demo-stopped-before-retry.json').read_text(encoding='utf-8-sig'))
                    check(prior['queue']['jobs']['steam-570'].get('autoStopped') and prior['queue']['jobs']['steam-570'].get('lastError')=='not-game-or-no-video','manual retry begins from the actual old categorical stop')
                    check(prior['entry'].get('videoUnavailableUntil',0)>0 and prior['entry'].get('staticUnavailableUntil',0)>0,'old unavailable Store deadlines are retained in the before record')
                    check(value['jobs']['steam-777']==prior['queue']['jobs']['steam-777'],'explicit demo retry cannot refund or alter the unrelated stopped job')
                    check(entry.get('lastManualRetry') and entry.get('lastManualRetry')!=prior['entry'].get('lastManualRetry'),'original fresh manual request bypasses old missing deadlines once')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'elapsedMs':value['elapsedMs'],'requests':requests,'rawResult':str((args.out/mode/'result.json').resolve())};reports.append(report)
            print(json.dumps({'case':mode,'ok':report['ok'],'failed':[c['label'] for c in checks if not c['ok']]}),flush=True)
            if not report['ok']:break
            continue
        if mode in partial_missing_cases:
            entry=value['entry'];job=value['jobs']['steam-570']
            absent='dynamic' if mode=='pair-no-video-poster-fails' else 'static'
            failed='static' if absent=='dynamic' else 'dynamic'
            field='videoUnavailableUntil' if absent=='dynamic' else 'staticUnavailableUntil'
            other='staticUnavailableUntil' if absent=='dynamic' else 'videoUnavailableUntil'
            check(value['workerCode']==0,'partial absence and source failure stay in the ordinary worker lane')
            check(job.get('state')=='pending' and job.get('attempts')==1 and job.get('lastError')=='media-http-404','actual failed transfer spends exactly one original queue attempt')
            check(entry.get('error')=='media-http-404' and entry.get('attempts')==1 and entry.get('retryAt',0)>0,'actual Store error and retry deadline remain intact')
            check(entry.get(field,0)>0,'conclusively absent requested slot retains its bounded unavailable deadline despite other failure')
            check(not entry.get(other),'failed transfer is not misclassified as confirmed missing media')
            check(not entry.get('staticReady') and not entry.get('dynamicReady'),'no failed or absent asset is published')
            check(not value['state'].get('activeCount') and not value['state'].get('workerPid'),'partial failure releases every active lane')
            recovered=None;recovery_requests=[]
            if all(c['ok'] for c in checks):
                healthy=Fixture('pair-page-recover');healthy_base=healthy.server.RequestHandlerClass
                class PartialRecovery(healthy_base):
                    def dispatch(self):
                        path=urlparse(self.path).path;recovery_requests.append(path)
                        if path=='/api/appdetails':
                            data={'steam_appid':570,'type':'game','name':'verified fixture','background_raw':'' if absent=='static' else HOST+'/assets/570/poster.jpg','movies':[] if absent=='dynamic' else [{'mp4':{'max':HOST+'/store_trailers/570/preview.mp4'}}]}
                            return self.send_body(json.dumps({'570':{'success':True,'data':data}}).encode(),kind='metadata')
                        if path.endswith('preview.mp4'):return self.send_body(body,extra={'ETag':'"bound-video"'},kind='video')
                        return super().dispatch()
                healthy.server.RequestHandlerClass=PartialRecovery;healthy.start()
                try:
                    resumed=subprocess.run([str(args.exe.resolve()),str((args.out/mode).resolve()),str(healthy.server.server_port),'pair-page-recover'],capture_output=True,creationflags=subprocess.CREATE_NO_WINDOW,timeout=20)
                    if resumed.returncode:raise RuntimeError(resumed.stderr.decode(errors='replace'))
                    recovered=json.loads(resumed.stdout)
                finally:healthy.close()
                check(recovered['jobs']['steam-570'].get('state')=='done' and not recovered['jobs']['steam-570'].get('lastError'),'same request completes after only the failed source recovers')
                check(recovered['entry'].get(failed+'Ready') and not recovered['entry'].get(absent+'Ready'),'recovery publishes only the previously failed slot')
                check(recovered['entry'].get(field)==entry.get(field),'recovery retains the original absence deadline without extending it')
                check(not any(path.startswith('/app/') for path in recovery_requests),'known missing video never causes another fallback-page request')
                check(not any(path.endswith(('.mp4','.webm','.m3u8')) for path in recovery_requests) if absent=='dynamic' else not any(path.endswith('poster.jpg') for path in recovery_requests),'recovery transfers no confirmed missing slot')
                check(not recovered['entry'].get('error') and not recovered['entry'].get('refreshRequested') and not recovered['state'].get('activeCount') and recovered['state'].get('nextDueAt',0)<0,'completed recovery releases debt and returns to idle')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'elapsedMs':value['elapsedMs'],'requests':requests,'rawResult':str((args.out/mode/('result-'+mode+'.json')).resolve()),'recoveryRequests':recovery_requests};reports.append(report)
            if recovered is not None:report['recoveryRaw']=str((args.out/mode/'result-pair-page-recover.json').resolve())
            print(json.dumps({'case':mode,'ok':report['ok'],'failed':[c['label'] for c in checks if not c['ok']]}),flush=True)
            if not report['ok']:break
            continue
        if mode=='pair-no-poster':
            entry=value['entry'];job=value['jobs']['steam-570']
            check(value['workerCode']==0,'valid video with no poster completes through the original worker')
            check(entry.get('dynamicReady') and not entry.get('staticReady'),'real dynamic asset is published without inventing a poster')
            check(entry.get('staticUnavailableUntil',0)>0 and not entry.get('videoUnavailableUntil'),'successful video publication preserves the requested static unavailability receipt')
            check(job.get('state')=='done' and not job.get('attempts') and not job.get('lastError'),'expected missing poster does not spend failure budget')
            check(not any(path.endswith('poster.jpg') or path.startswith('/app/') for path in requests),'missing poster and offered video start no doomed or fallback requests')
            check(not entry.get('error') and not entry.get('refreshRequested'),'completed pair has no outstanding error or user edit')
            check(not value['state'].get('activeCount') and not value['state'].get('workerPid') and value['state'].get('nextDueAt',0)<0,'completion returns to idle')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'elapsedMs':value['elapsedMs'],'requests':requests,'rawResult':str((args.out/mode/'result.json').resolve())};reports.append(report)
            print(json.dumps({'case':mode,'ok':report['ok'],'failed':[c['label'] for c in checks if not c['ok']]}),flush=True)
            if not report['ok']:break
            continue
        if mode in unavailable_cases:
            entry=value['entry'];original=value['originalEntry'];job=value['jobs']['steam-570']
            slot='dynamic' if mode.startswith('slot-dynamic-') else 'static'
            requested='videoUnavailableUntil' if slot=='dynamic' else 'staticUnavailableUntil'
            unrequested='staticUnavailableUntil' if slot=='dynamic' else 'videoUnavailableUntil'
            reason='store-unavailable' if mode.endswith('-store-unavailable') else 'not-game-or-no-video'
            check(value['workerCode']==0,'explicit metadata absence settles through the original worker')
            check(entry.get('assets')==original.get('assets') and entry.get('staticReady') and entry.get('dynamicReady'),'explicit source absence retains both exact playable cached assets')
            check(entry.get(requested,0)>0,'the requested slot receives its bounded unavailable deadline')
            check(entry.get(unrequested,0)==original.get(unrequested,0),'the unrequested slot never receives a new unavailable deadline')
            check(job.get('state')=='unavailable' and job.get('autoStopped') and job.get('lastError')==reason and job.get('stopReason')==reason,'original explicit unavailable outcome is preserved without a false success')
            check(not job.get('attempts') and not job.get('automaticElapsedMs'),'explicit absence spends no failed network retry budget')
            check(not entry.get('refreshRequested') and not entry.get('error') and not entry.get('taskSlots') and not entry.get('leaseUntil'),'the owned request and lease settle without error or stranded intent')
            check(requests.count('/api/appdetails')==(3 if reason=='store-unavailable' else 1),'the existing bounded region fallback remains exact')
            check(all(path=='/api/appdetails' for path in requests),'confirmed source absence launches no page or asset transfer')
            check(not value['state'].get('activeCount') and not value['state'].get('workerPid') and value['state'].get('nextDueAt',0)<0,'unavailable settlement returns to idle')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'elapsedMs':value['elapsedMs'],'requests':requests,'rawResult':str((args.out/mode/('result-'+mode+'.json')).resolve())};reports.append(report)
            print(json.dumps({'case':mode,'ok':report['ok'],'failed':[c['label'] for c in checks if not c['ok']]}),flush=True)
            if not report['ok']:break
            continue
        if mode in slot_cases:
            entry=value['entry'];original=value['originalEntry'];job=value['jobs']['steam-570']
            slot='dynamic' if mode.startswith('slot-dynamic-') else 'static';other='static' if slot=='dynamic' else 'dynamic'
            check(value['workerCode']==0,'slot-specific refresh is settled through the ordinary worker')
            check(entry.get(slot+'Ready') and entry.get('assets',{}).get(slot)!=original['assets'][slot],'the requested asset is actually replaced')
            check(entry.get('assets',{}).get(other)==original['assets'][other],'the unrequested cached asset stays byte-identical')
            check(job.get('state')=='done' and not job.get('autoStopped') and not job.get('lastError'),'successful one-slot work is not stopped as missing unrequested media')
            check(job.get('attempts')==0 and not job.get('automaticElapsedMs'),'unrelated metadata does not consume retry attempts or time')
            check(not entry.get('refreshRequested') and not entry.get('error'),'successful requested replacement clears its pending intent and error')
            check(entry.get('videoUnavailableUntil',0)==original.get('videoUnavailableUntil',0) and entry.get('staticUnavailableUntil',0)==original.get('staticUnavailableUntil',0),'unrequested missing metadata does not create an unavailable deadline')
            check(requests.count('/api/appdetails')==1,'one admitted metadata read supplies the requested asset')
            check(not any(path.startswith('/app/') for path in requests),'one-slot refresh does not fetch an unneeded video fallback page')
            check(not any(path.endswith(('.mp4','.webm','.m3u8')) for path in requests) if slot=='static' else not any(path.endswith('poster.jpg') for path in requests),'one-slot refresh never transfers the other asset')
            asset=entry.get('assets',{}).get(slot,{});file=args.out/mode/'artwork/video'/(asset.get('id','missing')+'.'+asset.get('extension','missing'))
            expected=body if slot=='dynamic' else b'\xff\xd8\xff\xe0'+b'\0'*64
            check(file.is_file() and hashlib.sha256(file.read_bytes()).digest()==hashlib.sha256(expected).digest(),'published bytes are the exact requested fixture asset')
            check(not value['state'].get('activeCount') and not value['state'].get('workerPid') and value['state'].get('nextDueAt',0)<0,'successful one-slot completion returns to event-driven idle')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'elapsedMs':value['elapsedMs'],'requests':requests,'rawResult':str((args.out/mode/('result-'+mode+'.json')).resolve())};reports.append(report)
            print(json.dumps({'case':mode,'ok':report['ok'],'failed':[c['label'] for c in checks if not c['ok']]}),flush=True)
            if not report['ok']:break
            continue
        if mode in pair_cases:
            entry=value['entry'];job=value['jobs']['steam-570'];original=value['originalEntry']
            check(value['workerCode']==0,'video page failure remains an ordinary per-game result')
            check(entry.get('staticReady') and entry.get('assets',{}).get('static')!=original.get('assets',{}).get('static'),'a failed video-only page cannot prevent the requested valid poster publication')
            check(job.get('state')=='pending' and job.get('attempts')==1 and job.get('lastError')=='media-http-404','the actual video failure spends one original attempt and is never reported as no-video or success')
            check(entry.get('error')=='media-http-404' and entry.get('retryAt',0)>0,'the Store preserves the real failed slot and original retry deadline')
            check(not entry.get('videoUnavailableUntil') and not entry.get('staticUnavailableUntil'),'unreadable page is not authoritative missing-media metadata')
            check(requests.count('/assets/570/poster.jpg')==1 and requests.index('/assets/570/poster.jpg')<requests.index('/app/570/'),'poster completes before the unrelated video page is read')
            check(not any(path.endswith(('.mp4','.webm','.m3u8')) for path in requests),'unconfirmed video is never downloaded')
            if mode=='cached-pair-page-fails':
                check(entry.get('refreshRequested') and entry.get('refreshSlot')=='dynamic' and entry.get('selectedVideo')==original.get('selectedVideo',{'appId':570,'url':HOST+'/store_trailers/570/preview.mp4'}),'selected video request remains pending independently of the replaced poster')
                check(entry['assets']['dynamic']==original['assets']['dynamic'],'failed selected lookup retains the exact previous video')
            check(not value['state'].get('activeCount') and not value['state'].get('workerPid'),'failed partial request releases all active lanes')
            recovery_requests=[];recovered=None
            if all(c['ok'] for c in checks):
                healthy=Fixture('pair-page-recover');healthy_base=healthy.server.RequestHandlerClass
                class PairRecovery(healthy_base):
                    def dispatch(self):
                        path=urlparse(self.path).path;recovery_requests.append(path)
                        if path=='/api/appdetails':
                            data={'steam_appid':570,'type':'game','name':'verified fixture','background_raw':HOST+'/assets/570/poster.jpg','movies':[{'mp4':{'max':HOST+'/store_trailers/570/preview.mp4'}}]}
                            return self.send_body(json.dumps({'570':{'success':True,'data':data}}).encode(),kind='metadata')
                        if path.endswith('preview.mp4'):return self.send_body(body,extra={'ETag':'"bound-video"'},kind='video')
                        return super().dispatch()
                healthy.server.RequestHandlerClass=PairRecovery;healthy.start()
                try:
                    resumed=subprocess.run([str(args.exe.resolve()),str((args.out/mode).resolve()),str(healthy.server.server_port),'pair-page-recover'],capture_output=True,creationflags=subprocess.CREATE_NO_WINDOW,timeout=20)
                    if resumed.returncode:raise RuntimeError(resumed.stderr.decode(errors='replace'))
                    recovered=json.loads(resumed.stdout)
                finally:healthy.close()
                check(recovered['jobs']['steam-570'].get('state')=='done' and not recovered['entry'].get('error') and not recovered['entry'].get('refreshRequested'),'same accepted request completes after video metadata recovers')
                check(recovered['entry']['assets']['static']==entry['assets']['static'] and not any(path.endswith('poster.jpg') for path in recovery_requests),'recovery reuses the completed poster instead of downloading it again')
                check(recovered['entry'].get('dynamicReady') and recovered['state'].get('nextDueAt',0)<0,'recovered video completes the pair and returns to idle')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'elapsedMs':value['elapsedMs'],'requests':requests,'rawResult':str((args.out/mode/('result-'+mode+'.json')).resolve()),'recoveryRequests':recovery_requests};reports.append(report)
            if recovered is not None:report['recoveryRaw']=str((args.out/mode/'result-pair-page-recover.json').resolve())
            print(json.dumps({'case':mode,'ok':report['ok'],'failed':[c['label'] for c in checks if not c['ok']]}),flush=True)
            if not report['ok']:break
            continue
        if mode=='publication-guards':
            check(value.get('ok') and value.get('mode')==mode,'original Queue and Store publication guard controls pass')
            check(not requests,'guard controls perform no network requests')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'nativeChecks':value.get('checks',0),'elapsedMs':round((time.monotonic()-started)*1000),'requests':requests,'rawResult':str((args.out/mode/'result.json').resolve())};reports.append(report)
            print(json.dumps({'case':mode,'ok':report['ok'],'nativeChecks':value.get('checks',0)}),flush=True)
            if not report['ok']:break
            continue
        if mode in directed:
            entry=value['entry'];job=value['jobs']['steam-570'];original=value['originalEntry'];failed=mode in ['cached-static-fail','cached-pair-fail']
            check(value['workerCode']==0,'one failed refresh remains an ordinary per-item result')
            check(entry.get('assets',{}).get('static')==original.get('assets',{}).get('static') if mode!='cached-static-ok' else entry.get('assets',{}).get('static')!=original.get('assets',{}).get('static'),'static failure/missing metadata retains fallback; success replaces it')
            check(job.get('state')=='pending' if failed else job.get('state')=='done','old usable static does not turn a failed refresh into a success receipt')
            check(job.get('attempts')==1 and job.get('lastError')=='media-http-404' if failed else job.get('attempts')==0,'failure spends exactly one original attempt while honest success spends none')
            check(bool(entry.get('refreshRequested'))==failed,'failed requested slot remains durable until a real result')
            check(entry.get('error')=='media-http-404' and entry.get('retryAt',0)>0 if failed else not entry.get('error'),'Store failure receipt and original retry deadline are retained')
            check(not value['state'].get('activeCount') and not value['state'].get('workerPid'),'settlement returns every active lane')
            if mode=='cached-pair-fail':
                check(value.get('publicationObserved') and value.get('inventoryBlockedUntilAcknowledgement') and value.get('concurrentInventoryCompleted'),'actual concurrent inventory waits until partial publication and queue receipt are atomic')
                check(entry.get('assets',{}).get('dynamic')!=original.get('assets',{}).get('dynamic'),'successful selected video publication is retained alongside static error')
                check(value['afterRepeatedInventory']['jobs']['steam-570'].get('attempts')==job.get('attempts') and value['afterRepeatedInventory']['jobs']['steam-570'].get('automaticElapsedMs')==job.get('automaticElapsedMs'),'partial publication plus repeated inventory cannot refund attempts or time')
            elif mode=='cached-static-missing':
                check(not any(path.endswith('poster.jpg') for path in requests),'empty poster metadata does not start a doomed transfer')
            recovered=None;recovery_requests=[]
            if failed and all(c['ok'] for c in checks):
                healthy=Fixture('cached-static-recover');healthy_base=healthy.server.RequestHandlerClass
                class Recovery(healthy_base):
                    def dispatch(self):
                        path=urlparse(self.path).path;recovery_requests.append(path)
                        if path=='/api/appdetails':
                            data={'steam_appid':570,'type':'game','name':'verified fixture','background_raw':HOST+'/assets/570/poster.jpg','movies':[{'mp4':{'max':HOST+'/store_trailers/570/preview.mp4'}}]}
                            return self.send_body(json.dumps({'570':{'success':True,'data':data}}).encode(),kind='metadata')
                        if path=='/assets/570/poster.jpg':return self.send_body(b'\xff\xd8\xff\xe0recovered-owned-poster',kind='poster')
                        return super().dispatch()
                healthy.server.RequestHandlerClass=Recovery;healthy.start()
                try:
                    resumed=subprocess.run([str(args.exe.resolve()),str((args.out/mode).resolve()),str(healthy.server.server_port),'cached-static-recover'],capture_output=True,creationflags=subprocess.CREATE_NO_WINDOW,timeout=20)
                    if resumed.returncode:raise RuntimeError(resumed.stderr.decode(errors='replace'))
                    recovered=json.loads(resumed.stdout)
                finally:healthy.close()
                check(recovered['workerCode']==0 and recovered['jobs']['steam-570'].get('state')=='done','same accepted request completes after source recovery')
                check(recovered['entry']['assets']['static']!=entry['assets']['static'] and not recovered['entry'].get('refreshRequested') and not recovered['entry'].get('error'),'real replacement clears only completed pending intent/error')
                check(recovered['entry']['assets']['dynamic']==entry['assets']['dynamic'],'recovery does not replace a previously successful or protected video')
                check(not any(path.endswith(('.mp4','.webm','.m3u8')) for path in recovery_requests),'static recovery does not redownload completed dynamic media')
                check(recovered['state'].get('nextDueAt',0)<0 and not recovered['state'].get('activeCount') and not recovered['state'].get('workerPid'),'complete recovery returns to an idle queue without relaunch work')
            report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'elapsedMs':value['elapsedMs'],'requests':requests,'rawResult':str((args.out/mode/('result-'+mode+'.json')).resolve())};reports.append(report)
            if recovered is not None:report.update(recoveryRaw=str((args.out/mode/'result-cached-static-recover.json').resolve()),recoveryRequests=recovery_requests)
            print(json.dumps({'case':mode,'ok':report['ok'],'failed':[c['label'] for c in checks if not c['ok']]}),flush=True)
            if not report['ok']:break
            continue
        ready=mode in ['same-game-formal','quoted-formal','legacy-metadata','slow-bytes']
        entry=value['entry'];job=value['jobs']['steam-570']
        check(bool(entry.get('dynamicReady'))==ready,'only correct formal source with productive transfer is published')
        if ready and entry.get('dynamicReady'):
            a=entry['assets']['dynamic'];file=args.out/mode/'artwork/video'/(a['id']+'.'+a['extension']);check(hashlib.sha256(file.read_bytes()).digest()==hashlib.sha256(body).digest(),'published bytes match exact declared source')
        elif mode not in ['slow-metadata','session']:
            check(not any(path.endswith('.mp4') or path.endswith('.webm') or path.endswith('.m3u8') for path in requests),'no decoration or other-game video is requested')
            check(job.get('lastError')=='no-dynamic-video','static remains usable with honest missing-video outcome')
        else:
            check(job.get('lastError')=='media-task-timeout','unproductive metadata and absolute session ceiling remain bounded')
            check(job.get('attempts')==1,'failed attempt retains retry budget')
        if mode=='slow-bytes':check(value['elapsedMs']>1000,'actual received bytes survive the original 500ms task timeout')
        check(value['state'].get('workerPid',0)==0 and value['state'].get('activeCount',0)==0,'finished task leaves no active lanes')
        report={'case':mode,'ok':all(c['ok'] for c in checks),'checks':checks,'elapsedMs':value['elapsedMs'],'requests':requests};reports.append(report)
        print(json.dumps({'case':mode,'ok':report['ok'],'failed':[c['label'] for c in checks if not c['ok']]}),flush=True)
    report={'ok':all(r['ok'] for r in reports),'checks':sum(len(r['checks']) for r in reports),'nativeChecks':sum(r.get('nativeChecks',0) for r in reports),'results':reports,'scope':'Production worker with real loopback WinHTTP and publishing; explicit AC fixture and short task/session limits for timing cases; captured Steam page replay only, no live cache/Steam writes'}
    with (args.out/'results.json').open('x',encoding='utf-8') as out:json.dump(report,out,indent=2)
    return 0 if report['ok'] else 1
if __name__=='__main__':raise SystemExit(main())
