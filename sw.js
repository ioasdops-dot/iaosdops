// 캐시 사용 안 함 - 항상 최신 파일 로드
self.addEventListener('install', function(e){
  self.skipWaiting();
});

// 앱 화면(index.html) 저장소 — 열 때 서버 응답을 기다리지 않고 저장된 화면을 바로 띄우고, 뒤에서 새 버전을 확인한다
var SHELL_CACHE = 'on-shell-v1';
self.addEventListener('activate', function(e){
  e.waitUntil(
    caches.keys().then(function(keys){
      return Promise.all(keys.filter(function(k){ return k!==SHELL_CACHE; }).map(function(k){ return caches.delete(k); }));
    }).then(function(){ return self.clients.claim(); })
  );
});

// 푸시 알림 수신 (앱이 꺼져있어도 동작) — 안드로이드는 기본 알림음까지 같이 울림
self.addEventListener('push', function(e){
  var data = {};
  try{ data = e.data ? e.data.json() : {}; }catch(err){ data = {title:'ON_이음', body: e.data ? e.data.text() : ''}; }
  var title = data.title || 'T1 환경미화사업부';
  var options = {
    body: data.body || '',
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    vibrate: [200,100,200],
    data: { url: data.url || './index.html', token: data.token || '' },
    tag: data.topic || 't1os-push'
  };
  // 출근 확인 알림: 안드로이드는 알림에 '출근 확인' 버튼이 붙는다 (아이폰은 버튼 없이 알림을 누르면 앱이 열려 출근 처리)
  if(data.actions && data.actions.length){ options.actions = data.actions; options.requireInteraction = true; }
  e.waitUntil(self.registration.showNotification(title, options));
});

// 알림 탭하면 앱으로 이동
var CHECKIN_CONFIRM_URL = 'https://ydheycuffbeefljgxemm.supabase.co/functions/v1/checkin-confirm';
self.addEventListener('notificationclick', function(e){
  e.notification.close();
  var targetUrl = (e.notification.data && e.notification.data.url) || './index.html';
  // '출근 확인' 버튼 — 앱을 열지 않고 서버에 출근 기록
  if(e.action === 'checkin'){
    var tk = (e.notification.data && e.notification.data.token) || '';
    e.waitUntil(
      fetch(CHECKIN_CONFIRM_URL, { method:'POST', headers:{'Content-Type':'text/plain'}, body: JSON.stringify({token: tk}) })
        .then(function(r){ return r.json(); })
        .catch(function(){ return {ok:false, msg:'네트워크 오류입니다. 앱에서 출근을 확인해 주세요'}; })
        .then(function(res){
          var title = res.ok ? (res.already ? '출근 확인됨' : '출근 처리 완료') : '출근 처리 실패';
          var body = res.ok ? (res.already ? (res.msg || '이미 처리되었습니다') : ((res.name ? res.name + '님 ' : '') + (res.time ? res.time + ' ' : '') + '출근이 기록되었습니다')) : (res.msg || '앱에서 출근을 확인해 주세요');
          return self.registration.showNotification(title, { body: body, icon: 'icon-192.png', badge: 'icon-192.png', tag: 'checkin-result', data: { url: targetUrl } });
        })
    );
    return;
  }
  e.waitUntil(
    clients.matchAll({type:'window', includeUncontrolled:true}).then(function(clientList){
      for(var i=0;i<clientList.length;i++){
        if('focus' in clientList[i]) return clientList[i].focus();
      }
      if(clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});


// ── 앱 화면 저장·즉시 열기·뒤에서 새 버전 확인 ──
function shellKey(){ return self.registration.scope + 'index.html'; }
function shellHash(buf){
  return crypto.subtle.digest('SHA-256', buf).then(function(h){
    var a=new Uint8Array(h), t='';
    for(var i=0;i<a.length;i++) t+=(a[i]<16?'0':'')+a[i].toString(16);
    return t;
  });
}
function shellRevalidate(cache, key, cached){
  return fetch(key, {cache:'no-cache'}).then(function(res){
    if(!res || !res.ok || res.redirected) return;
    var oe=cached.headers.get('etag'), ne=res.headers.get('etag');
    var ol=cached.headers.get('last-modified'), nl=res.headers.get('last-modified');
    var changed = (oe&&ne) ? (oe!==ne) : ((ol&&nl) ? (ol!==nl) : false);
    if(!changed) return;
    // 버전 표시(ETag 등)만 다르고 파일 내용은 같은 경우가 있어, 내용을 직접 비교해서
    // 실제로 달라졌을 때만 "새 버전" 알림을 보낸다. 내용이 같으면 조용히 표시값만 갱신.
    return Promise.all([cached.arrayBuffer(), res.clone().arrayBuffer()]).then(function(b){
      return Promise.all([shellHash(b[0]), shellHash(b[1])]);
    }).then(function(h){
      var same = (h[0]===h[1]);
      return cache.put(key, res).then(function(){
        if(same) return;
        return self.clients.matchAll({type:'window'}).then(function(list){
          list.forEach(function(c){ try{ c.postMessage({type:'t1-update'}); }catch(err){} });
        });
      });
    });
  }).catch(function(){ /* 네트워크가 안 되면 저장된 화면을 계속 사용 */ });
}
function shellResponse(e){
  var key=shellKey();
  return caches.open(SHELL_CACHE).then(function(cache){
    return cache.match(key).then(function(cached){
      if(cached){
        e.waitUntil(shellRevalidate(cache, key, cached.clone()));   // 화면에 넘기기 전에 복제본을 만들어 비교에 사용
        return cached;
      }
      // 처음 한 번은 서버에서 받아 저장
      return fetch(key, {cache:'no-cache'}).then(function(res){
        if(res && res.ok && !res.redirected){ cache.put(key, res.clone()); }
        return res;
      });
    });
  });
}

self.addEventListener('fetch', function(e){
  // 페이지 자체를 처음 여는 요청(주소 입력, 홈화면 아이콘 실행 등)은
  // 서비스워커가 가로채지 않고 브라우저가 직접 처리하게 둔다.
  // (여기서 가로챈 fetch가 어떤 이유로든 멈추면 화면이 영원히 빈 화면으로 남는 문제가 있었음)
  if(e.request.mode==='navigate'){
    var nu=new URL(e.request.url), sp=new URL(self.registration.scope).pathname;
    var isShell = nu.origin===self.location.origin && (nu.pathname===sp || nu.pathname===sp+'index.html');
    if(!isShell || nu.searchParams.get('nosw')) return;   // 앱 첫 화면이 아닌 페이지, 또는 ?nosw=1 (비상 우회)은 브라우저가 직접 처리
    e.respondWith(shellResponse(e));
    return;
  }
  // Supabase API·외부 CDN 등 다른 출처로 가는 요청은 그대로 네트워크로 흘려보낸다.
  // iOS Safari는 서비스워커가 가로챈 요청을 처리하는 속도가 느려서, 화면 하나에서
  // API를 수십 개씩 병렬로 부르는 이 앱 특성상 가로채면 로딩이 10초 이상 걸리는 문제가 있었음.
  // 이 서비스워커는 애초에 캐시를 안 쓰므로(위 주석 참고) 가로채도 얻는 이점이 없다.
  if(e.request.url.indexOf(self.location.origin)!==0){
    return;
  }
  // 그 외 우리 앱 자체 파일(아이콘 등)은 네트워크에서만 가져오되, 8초 넘게 응답이 없으면
  // 무한 대기하지 않고 바로 에러로 처리(타임아웃 안전장치)
  e.respondWith(
    Promise.race([
      fetch(e.request),
      new Promise(function(_, reject){ setTimeout(function(){ reject(new Error('timeout')); }, 8000); })
    ]).catch(function(err){
      return new Response('오프라인 상태이거나 네트워크 연결에 실패했습니다.', {
        status: 503,
        statusText: 'Network Error',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    })
  );
});
