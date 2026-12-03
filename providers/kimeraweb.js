// providers/kimeraweb.js
const BASE_URL = "https://kimeraweb.com";
const TMDB_API_KEY = "TU_TMDB_API_KEY";

function fetchTmdbLatinoTitle(tmdbId, mediaType) {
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

      const releaseDate =
        endpoint === "tv" ? data.first_air_date : data.release_date;
      const year = releaseDate ? releaseDate.slice(0, 4) : "";

      // Si el título en es-MX y el original difieren (ej. "Sobrenatural" vs "Supernatural"),
      // devolvemos ambos para intentar primero en español latino y respaldar con el original.
      const queries = [];
      if (latinoTitle) queries.push(latinoTitle.trim());
      if (originalTitle && originalTitle.trim() !== latinoTitle.trim()) {
        queries.push(originalTitle.trim());
      }

      return { queries, year };
    })
    .catch(() => ({ queries: [], year: "" }));
}

function isLatinoSource(text) {
  const lower = (text || "").toLowerCase();
  // Prioriza latino y descarta castellano/sub si el sitio distingue pistas
  if (lower.indexOf("castellano") !== -1 || lower.indexOf("español españa") !== -1) {
    return false;
  }
  return (
    lower.indexOf("latino") !== -1 ||
    lower.indexOf("español latino") !== -1 ||
    lower.indexOf("es-mx") !== -1 ||
    lower.indexOf("lat") !== -1
  );
}

function searchKimeraCatalog(query) {
  const searchUrl = `${BASE_URL}/catalog?q=${encodeURIComponent(query)}`;

  return fetch(searchUrl, {
    headers: {
      "User-Agent": "Mozilla/5.0",
      "Accept-Language": "es-MX,es-419;q=0.9,es;q=0.8",
      "Referer": `${BASE_URL}/`
    }
  })
    .then((res) => res.text())
    .then((html) => {
      const links = [];
      const hrefRegex = /href="([^"]*(?:\/(?:movie|series|serie|pelicula|watch|ver|title)\/[^"]*|\/[a-z0-9-]+-\d{4}[^"]*))"/gi;
      let match;

      while ((match = hrefRegex.exec(html)) !== null) {
        const rawHref = match[1];
        const fullUrl = rawHref.startsWith("http")
          ? rawHref
          : `${BASE_URL}${rawHref.startsWith("/") ? "" : "/"}${rawHref}`;

        if (links.indexOf(fullUrl) === -1) {
          links.push(fullUrl);
        }
      }

      return links;
    })
    .catch(() => []);
}

function buildNuvioStream(streamUrl, quality, refererUrl) {
  return {
    name: "KimeraWeb [Latino]",
    title: `Español Latino${quality ? " • " + quality : ""}`,
    url: streamUrl,
    quality: quality || "HD",
    headers: {
      "User-Agent": "Mozilla/5.0",
      "Referer": refererUrl || `${BASE_URL}/`
    }
  };
}

function getStreams(tmdbId, mediaType, season, episode) {
  if (!tmdbId) {
    return Promise.resolve([]);
  }

  return fetchTmdbLatinoTitle(tmdbId, mediaType).then((meta) => {
    if (!meta.queries.length) {
      return [];
    }

    // 1. Busca primero con el título en español latino (es-MX)
    return searchKimeraCatalog(meta.queries[0]).then((firstResults) => {
      if (firstResults.length || meta.queries.length < 2) {
        return firstResults;
      }
      // 2. Respaldo: si el catálogo indexa el título original (ej. "Supernatural"), búscalo también
      return searchKimeraCatalog(meta.queries[1]);
    }).then((candidateUrls) => {
      if (!candidateUrls.length) {
        return [];
      }

      // Aquí abres candidateUrls[0] (y season/episode si mediaType === "tv"),
      // filtras las opciones que cumplan isLatinoSource(...)
      // y retornas los objetos creados con buildNuvioStream(url, calidad, pageUrl).
      return [];
    });
  });
}

module.exports = { getStreams };
