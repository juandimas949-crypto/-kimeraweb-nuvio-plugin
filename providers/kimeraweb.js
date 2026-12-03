// providers/kimeraweb.js
const BASE_URL = "https://kimeraweb.com";
const TMDB_API_KEY = "TU_TMDB_API_KEY";

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
  "Accept-Language": "es-MX,es-419;q=0.9,es;q=0.8",
  "Referer": `${BASE_URL}/`
};

function fetchTmdbTitles(tmdbId, mediaType) {
  const endpoint = mediaType === "tv" ? "tv" : "movie";
  const url =
    `https://api.themoviedb.org/3/${endpoint}/${tmdbId}` +
    `?api_key=${TMDB_API_KEY}&language=es-MX`;

  return fetch(url)
    .then((res) => res.json())
    .then((data) => {
      const latinoTitle =
        endpoint === "tv"
          ? data.name || data.original_name || ""
          : data.title || data.original_title || "";

      const originalTitle =
        endpoint === "tv" ? data.original_name || "" : data.original_title || "";

      const queries = [];
      if (latinoTitle) queries.push(latinoTitle.trim());
      if (originalTitle && originalTitle.trim() !== latinoTitle.trim()) {
        queries.push(originalTitle.trim());
      }
      return queries;
    })
    .catch(() => []);
}

function searchCatalog(query, mediaType) {
  const searchUrl = `${BASE_URL}/catalog?q=${encodeURIComponent(query)}`;
  const section = mediaType === "tv" ? "series" : "movies";

  return fetch(searchUrl, { headers: HEADERS })
    .then((res) => res.text())
    .then((html) => {
      // Captura rutas como /series/supernatural-1611 o /movies/<slug>-<id>
      const regex = new RegExp(
        `href="((?:https?:\\/\\/kimeraweb\\.com)?\\/(?:series|movies|movie|peliculas)\\/[a-z0-9-]+-\\d+)"`,
        "gi"
      );
      const matches = [];
      let m;

      while ((m = regex.exec(html)) !== null) {
        const fullUrl = m[1].startsWith("http") ? m[1] : `${BASE_URL}${m[1]}`;
        if (matches.indexOf(fullUrl) === -1) {
          matches.push(fullUrl);
        }
      }

      // Prioriza coincidencia con /series/ si es TV
      const preferred = matches.filter((u) => u.indexOf(`/${section}/`) !== -1);
      return preferred.length ? preferred : matches;
    })
    .catch(() => []);
}

function resolveWatchPageUrl(titleUrl, mediaType, season, episode) {
  return fetch(titleUrl, { headers: HEADERS })
    .then((res) => res.text())
    .then((html) => {
      if (mediaType === "tv") {
        // Busca el enlace exacto /watch/<watchId>/season-<season>/episode-<episode>
        const epRegex = new RegExp(
          `href="((?:https?:\\/\\/kimeraweb\\.com)?\\/[^"]*\\/watch\\/\\d+\\/season-${season}\\/episode-${episode}[^"]*)"`,
          "i"
        );
        const epMatch = epRegex.exec(html);
        if (epMatch) {
          return epMatch[1].startsWith("http")
            ? epMatch[1]
            : `${BASE_URL}${epMatch[1]}`;
        }

        // Respaldo: extrae cualquier watchId de la ficha y construye la ruta
        const watchIdMatch = /\/watch\/(\d+)\/season-\d+\/episode-\d+/i.exec(html);
        if (watchIdMatch) {
          const baseClean = titleUrl.replace(/\/$/, "");
          return `${baseClean}/watch/${watchIdMatch[1]}/season-${season}/episode-${episode}`;
        }
        return null;
      }

      // Para películas: busca enlace /watch/<watchId>
      const movieWatchMatch = /href="((?:https?:\/\/kimeraweb\.com)?\/[^"]*\/watch\/\d+[^"]*)"/i.exec(html);
      if (movieWatchMatch) {
        return movieWatchMatch[1].startsWith("http")
          ? movieWatchMatch[1]
          : `${BASE_URL}${movieWatchMatch[1]}`;
      }
      return titleUrl;
    })
    .catch(() => null);
}

function extractStreamsFromWatchPage(watchUrl) {
  return fetch(watchUrl, { headers: HEADERS })
    .then((res) => res.text())
    .then((html) => {
      const streams = [];

      // 1. Busca enlaces directos .m3u8 o .mp4 embebidos en el HTML o scripts inline
      const directRegex = /(https?:\/\/[^"'\\\s<>]+\.(?:m3u8|mp4)(?:\?[^"'\\\s<>]*)?)/gi;
      let directMatch;
      while ((directMatch = directRegex.exec(html)) !== null) {
        streams.push({
          name: "KimeraWeb [Latino]",
          title: "Español Latino • Directo",
          url: directMatch[1],
          quality: "HD",
          headers: {
            "User-Agent": HEADERS["User-Agent"],
            "Referer": watchUrl
          }
        });
      }

      // 2. Busca iframes del reproductor (ej. embed / player)
      const iframeRegex = /<iframe[^>]+src=["']([^"']+)["']/gi;
      let iframeMatch;
      while ((iframeMatch = iframeRegex.exec(html)) !== null) {
        const src = iframeMatch[1].startsWith("//")
          ? `https:${iframeMatch[1]}`
          : iframeMatch[1];

        // Descarta scripts de analítica o publicidad comunes
        if (src.indexOf("google") === -1 && src.indexOf("facebook") === -1) {
          streams.push({
            name: "KimeraWeb [Latino]",
            title: "Español Latino • Reproductor",
            url: src,
            quality: "HD",
            headers: {
              "User-Agent": HEADERS["User-Agent"],
              "Referer": watchUrl
            }
          });
        }
      }

      return streams;
    })
    .catch(() => []);
}

function getStreams(tmdbId, mediaType, season, episode) {
  if (!tmdbId) {
    return Promise.resolve([]);
  }

  return fetchTmdbTitles(tmdbId, mediaType).then((queries) => {
    if (!queries.length) {
      return [];
    }

    return searchCatalog(queries[0], mediaType)
      .then((urls) => {
        if (urls.length || queries.length < 2) {
          return urls;
        }
        return searchCatalog(queries[1], mediaType);
      })
      .then((candidateUrls) => {
        if (!candidateUrls.length) {
          return [];
        }
        return resolveWatchPageUrl(candidateUrls[0], mediaType, season, episode);
      })
      .then((watchUrl) => {
        if (!watchUrl) {
          return [];
        }
        return extractStreamsFromWatchPage(watchUrl);
      });
  });
}

module.exports = { getStreams };
