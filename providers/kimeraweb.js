// providers/kimeraweb.js
// Compatible con QuickJS/Hermes: solo .then(), sin async/await, sin ?.
var cheerio = require('cheerio-without-node-native');
var axios = require('axios');

var BASE = 'https://kimeraweb.com';
var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
var HEADERS = {
  'User-Agent': UA,
  'Referer': BASE + '/',
  'Accept-Language': 'es-ES,es;q=0.9'
};

// CONFIG: si la búsqueda del sitio cambia, agrega aquí la ruta correcta
var SEARCH_PATHS = ['/search?q=', '/catalog?q='];

function norm(s) {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function httpGet(url) {
  return axios.get(url, { headers: HEADERS, timeout: 15000 }).then(function (r) {
    return r.data;
  });
}

// 1) Obtener el título en español desde TMDB
function tmdbTitle(tmdbId, mediaType) {
  var path = mediaType === 'movie' ? '/movie/' : '/tv/';
  return httpGet('https://www.themoviedb.org' + path + tmdbId + '?language=es')
    .then(function (html) {
      var m = html.match(/property="og:title"[^>]*content="([^"]*)"/);
      if (!m) m = html.match(/content="([^"]*)"[^>]*property="og:title"/);
      if (!m) m = html.match(/<title>([^<|]+)/);
      var t = m ? m[1] : '';
      return t.replace(/\(\d{4}\)/, '').trim();
    });
}

// 2) Buscar ese título en Kimera
function parseResults(html, kind, title) {
  var $ = cheerio.load(html);
  var want = norm(title);
  var out = [];
  $('a').each(function (i, el) {
    var href = $(el).attr('href') || '';
    if (href.indexOf(kind) !== 0) return;
    if (href.length <= kind.length) return;
    var text = norm($(el).text());
    if (!text) return;
    if (text.indexOf(want) !== -1 || want.indexOf(text) !== -1) {
      var full = href.indexOf('http') === 0 ? href : BASE + href;
      if (out.indexOf(full) === -1) out.push(full);
    }
  });
  return out;
}

function searchKimera(title, mediaType) {
  var kind = mediaType === 'movie' ? '/movies/' : '/series/';
  var q = encodeURIComponent(title);
  function tryOne(i) {
    if (i >= SEARCH_PATHS.length) return Promise.resolve([]);
    return httpGet(BASE + SEARCH_PATHS[i] + q).then(function (html) {
      var links = parseResults(html, kind, title);
      if (links.length) return links;
      return tryOne(i + 1);
    }).catch(function () {
      return tryOne(i + 1);
    });
  }
  return tryOne(0);
}

// 3) Extraer streams (m3u8) de la página de reproducción
function makeStream(url, label) {
  return {
    name: 'Kimera Web',
    title: 'Kimera ' + label,
    url: url,
    quality: 'Auto',
    headers: { 'User-Agent': UA, 'Referer': BASE + '/' }
  };
}

function streamsFromWatch(url) {
  return httpGet(url).then(function (html) {
    var streams = [];
    var seen = {};
    var m;
    var re = /https?:\/\/[^"'\s\\]+\/media\/video\/\d+/g;
    while ((m = re.exec(html)) !== null) {
      if (!seen[m[0]]) {
        seen[m[0]] = 1;
        streams.push(makeStream(m[0], 'Opcion ' + streams.length + 1));
      }
    }
    if (!streams.length) {
      var re2 = /https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*/g;
      while ((m = re2.exec(html)) !== null) {
        if (m[0].indexOf('/stream/audio/') !== -1) continue;
        if (!seen[m[0]]) {
          seen[m[0]] = 1;
          streams.push(makeStream(m[0], 'HLS ' + streams.length + 1));
        }
      }
    }
    return streams;
  });
}

// 4) Para series: localizar la URL del episodio S/E
function episodeWatchUrl(seriesUrl, season, episode) {
  return httpGet(seriesUrl).then(function (html) {
    var pat = new RegExp('(/series/[^"\'\\s]+/watch/\\d+/season-' + season + '/episode-' + episode + ')', 'g');
    var m = pat.exec(html);
    if (m) return BASE + m[1];
    var m2 = html.match(/\/series\/[^"'\s]+\/watch/);
    if (!m2) return null;
    return httpGet(BASE + m2[0]).then(function (html2) {
      var pat2 = new RegExp('(/series/[^"\'\\s]+/watch/\\d+/season-' + season + '/episode-' + episode + ')', 'g');
      var m3 = pat2.exec(html2);
      return m3 ? BASE + m3[1] : null;
    });
  });
}

// FUNCIÓN PRINCIPAL QUE EXIGE NUVIO
function getStreams(tmdbId, mediaType, season, episode) {
  console.log('[Kimera] getStreams:', tmdbId, mediaType, 'S' + season, 'E' + episode);
  return tmdbTitle(tmdbId, mediaType)
    .then(function (title) {
      if (!title) return [];
      return searchKimera(title, mediaType).then(function (links) {
        if (!links.length) {
          console.log('[Kimera] Sin resultados para:', title);
          return [];
        }
        var detail = links[0];
        if (mediaType === 'movie') {
          return streamsFromWatch(detail + '/watch');
        }
        return episodeWatchUrl(detail, season, episode).then(function (w) {
          if (!w) return [];
          return streamsFromWatch(w);
        });
      });
    })
    .catch(function (e) {
      console.error('[Kimera] Error:', e && e.message);
      return [];
    });
}

module.exports = { getStreams: getStreams };
