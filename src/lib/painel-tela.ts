// Tela /painel: HTML autônomo, sem o app (sem menu nem login), para um celular antigo em standby (Chrome 60 / WebView
// do Android 7). Só ES5 (var, function, XMLHttpRequest) e CSS simples (flex). Nenhum dado vai no HTML: a tela chama
// GET /api/painel/status com o ?token= da própria URL; sem token ou token inválido → "Painel bloqueado".
export const HTML_PAINEL = `<!doctype html>
<html lang="pt-BR"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#000000">
<title>Painel ConciliaFlow</title>
<style>
html,body{margin:0;padding:0;background:#000;color:#fff;font-family:Roboto,Arial,sans-serif;overflow:hidden;height:100%}
#tela{padding:10px 14px;-webkit-box-sizing:border-box;box-sizing:border-box;height:100%;display:-webkit-box;display:flex;-webkit-box-orient:vertical;flex-direction:column}
.topo{display:flex;justify-content:space-between;align-items:baseline}
#relogio{font-size:44px;font-weight:bold;letter-spacing:1px}
#mes{font-size:20px;color:#bbb}
#alertas div{background:#5a0000;color:#fff;font-size:20px;font-weight:bold;padding:6px 10px;margin:4px 0;border-left:6px solid #ff4d4d}
#falhas{display:none;background:#5a4a00;color:#ffe066;font-size:18px;padding:4px 10px;margin:4px 0}
#offline{display:none;background:#5a4a00;color:#ffe066;font-size:18px;padding:4px 10px;margin:4px 0}
.blocos{display:flex;flex-wrap:wrap;flex:1;min-height:0}
.bloco{flex:1 1 300px;margin:4px;padding:8px 10px;border:1px solid #333;min-width:0}
.titulo{font-size:16px;color:#aaa;text-transform:uppercase;letter-spacing:1px;margin-bottom:4px}
.linha{display:flex;justify-content:space-between;font-size:22px;padding:2px 0}
.linha span:last-child{font-weight:bold}
#resultado{font-size:40px;font-weight:bold;text-align:right;margin-top:4px}
.pos{color:#33ff77}.neg{color:#ff5555}
.barra{height:22px;background:#222;border:1px solid #555;margin:6px 0}
#barra{height:100%;width:0;background:#33ff77}
#pct{font-size:40px;font-weight:bold}
.sync{display:flex;flex-wrap:wrap;align-items:center;font-size:18px;padding:3px 0;border-bottom:1px solid #1a1a1a}
.bola{width:16px;height:16px;border-radius:8px;margin-right:8px;flex:0 0 16px;background:#666}
.b-ok{background:#33ff77}.b-erro{background:#ff4d4d}.b-aviso{background:#ffcc00}.b-rodando{background:#3399ff}
.sync .nome{flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.sync .hora{color:#ccc;width:100%;padding-left:24px;font-size:17px}
#rodape{font-size:16px;color:#888;text-align:right;padding-top:4px}
#bloqueado{display:none;height:100%;align-items:center;justify-content:center;font-size:36px;font-weight:bold;color:#ff5555;text-align:center}
</style></head>
<body>
<div id="bloqueado">Painel bloqueado</div>
<div id="tela" style="display:none">
  <div class="topo"><div id="relogio">--:--</div><div id="mes"></div></div>
  <div id="alertas"></div>
  <div id="offline"></div>
  <div id="falhas"></div>
  <div class="blocos">
    <div class="bloco"><div class="titulo">Resultado do mês</div>
      <div class="linha"><span>Receitas</span><span id="v-receitas">—</span></div>
      <div class="linha"><span>Despesas</span><span id="v-despesas">—</span></div>
      <div class="linha"><span>Retiradas</span><span id="v-retiradas">—</span></div>
      <div id="resultado">—</div>
    </div>
    <div class="bloco"><div class="titulo">Conciliação</div>
      <div id="pct">—</div>
      <div class="barra"><div id="barra"></div></div>
      <div class="linha"><span>Pendentes</span><span id="v-pendentes">—</span></div>
      <div class="linha"><span>Aprovações pendentes</span><span id="v-aprovacoes">—</span></div>
      <div class="linha"><span>Contas vencidas / hoje</span><span id="v-vencidas">—</span></div>
    </div>
    <div class="bloco"><div class="titulo">Sincronizações</div><div id="syncs"></div></div>
  </div>
  <div id="rodape">—</div>
</div>
<script>
(function () {
  var token = (function () { var m = /[?&]token=([^&#]*)/.exec(location.search); return m ? decodeURIComponent(m[1].replace(/\\+/g, ' ')) : ''; })();
  var mesQ = (function () { var m = /[?&]mes=(\\d{4}-\\d{2})/.exec(location.search); return m ? m[1] : ''; })();
  var el = function (id) { return document.getElementById(id); };
  var ultimoOk = 0, falhaDesde = 0, temDados = false;
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  function brt(t) { return new Date(t - 3 * 3600000); }
  function hhmm(t) { var d = brt(t); return p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()); }
  function reais(v) {
    var n = Number(v) || 0, neg = n < 0, s = Math.abs(n).toFixed(2).split('.');
    var i = s[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g, '.');
    return (neg ? '-' : '') + 'R$ ' + i + ',' + s[1];
  }
  function bloquear() { el('tela').style.display = 'none'; el('bloqueado').style.display = 'flex'; }
  function texto(id, t) { el(id).textContent = t; }
  function haMin(iso) {
    var t = Date.parse(iso); if (!t) return '—';
    var m = Math.max(0, Math.round((Date.now() - t) / 60000));
    var q = m < 60 ? m + ' min' : (m < 1440 ? Math.floor(m / 60) + ' h' : Math.floor(m / 1440) + ' d');
    return 'há ' + q + ' (' + hhmm(t) + ')';
  }
  function desenhar(s) {
    temDados = true;
    el('bloqueado').style.display = 'none'; el('tela').style.display = 'flex';
    texto('mes', s.mes.slice(5, 7) + '/' + s.mes.slice(0, 4));
    var res = s.resultado, con = s.conciliacao, ex = s.extras || {};
    function num(v) { return v === null || v === undefined ? '\u2014' : String(v); }
    texto('v-receitas', res ? reais(res.receitas) : '\u2014');
    texto('v-despesas', res ? reais(res.despesas) : '\u2014');
    texto('v-retiradas', res ? reais(res.retiradas) : '\u2014');
    var r = el('resultado'); r.textContent = res ? reais(res.resultado) : '\u2014'; r.className = res ? (res.resultado < 0 ? 'neg' : 'pos') : '';
    var pc = con ? Math.max(0, Math.min(100, Number(con.percentual) || 0)) : 0;
    texto('pct', con ? pc + '%' : '\u2014'); el('barra').style.width = pc + '%';
    el('barra').style.background = pc >= 100 ? '#33ff77' : (pc >= 80 ? '#ffcc00' : '#ff5555');
    texto('v-pendentes', con ? String(con.pendentes) : '\u2014');
    texto('v-aprovacoes', num(ex.aprovacoes_pendentes));
    texto('v-vencidas', num(ex.contas_pagar_vencidas) + ' / ' + num(ex.contas_pagar_hoje));
    var fl = s.falhas || [], fe = [];
    for (var k = 0; k < fl.length; k++) fe.push(fl[k].etapa);
    var fb = el('falhas'); fb.textContent = fe.length ? 'Falha ao ler: ' + fe.join(', ') : ''; fb.style.display = fe.length ? 'block' : 'none';
    var a = el('alertas'); a.innerHTML = '';
    for (var i = 0; i < s.alertas.length; i++) { var d = document.createElement('div'); d.textContent = s.alertas[i]; a.appendChild(d); }
    var box = el('syncs'); box.innerHTML = '';
    for (var j = 0; j < s.sincronizacoes.length; j++) {
      var x = s.sincronizacoes[j], linha = document.createElement('div'); linha.className = 'sync';
      var b = document.createElement('div'); b.className = 'bola b-' + x.status; linha.appendChild(b);
      var nm = document.createElement('div'); nm.className = 'nome'; nm.textContent = x.nome; linha.appendChild(nm);
      var h = document.createElement('div'); h.className = 'hora';
      h.textContent = 'última: ' + (x.ultima ? haMin(x.ultima) : '—') + ' · próxima: ' + (x.proxima ? hhmm(Date.parse(x.proxima)) : '—');
      linha.appendChild(h); box.appendChild(linha);
    }
  }
  function buscar() {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', '/api/painel/status' + (mesQ ? '?mes=' + mesQ : ''), true);
    xhr.setRequestHeader('x-painel-token', token);
    xhr.timeout = 30000;
    xhr.onload = function () {
      if (xhr.status === 401) { bloquear(); return; }
      if (xhr.status !== 200) { falhou(); return; }
      try { desenhar(JSON.parse(xhr.responseText)); ultimoOk = Date.now(); falhaDesde = 0; el('offline').style.display = 'none'; } catch (e) { falhou(); }
    };
    xhr.onerror = falhou; xhr.ontimeout = falhou;
    xhr.send();
  }
  function falhou() {
    if (!falhaDesde) falhaDesde = Date.now();
    if (temDados) { var o = el('offline'); o.textContent = 'sem conexão desde ' + hhmm(falhaDesde); o.style.display = 'block'; }
  }
  function relogio() {
    texto('relogio', hhmm(Date.now()));
    if (ultimoOk) texto('rodape', 'atualizado há ' + Math.round((Date.now() - ultimoOk) / 1000) + ' s');
  }
  function deslocar() {
    var dx = Math.round(Math.random() * 4) - 2, dy = Math.round(Math.random() * 4) - 2;
    var t = el('tela'); t.style.transform = 'translate(' + dx + 'px,' + dy + 'px)'; t.style.webkitTransform = t.style.transform;
  }
  function manterLigada() {
    try {
      if (navigator.wakeLock && navigator.wakeLock.request) navigator.wakeLock.request('screen').then(function () {}, function () {});
    } catch (e) {}
  }
  if (!token) { bloquear(); return; }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { manterLigada(); buscar(); } });
  manterLigada(); buscar(); relogio();
  setInterval(buscar, 60000); setInterval(relogio, 1000); setInterval(deslocar, 180000);
})();
</script>
</body></html>`;
