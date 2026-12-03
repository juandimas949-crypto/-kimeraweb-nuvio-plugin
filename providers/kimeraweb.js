const cheerio = require('cheerio-without-node-native');
const axios = require('axios');

const BASE_URL = 'https://kimeraweb.com';
const CDN_BASE = 'https://cloudcdn.sbs';
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const headers = {
  'User-Agent': USER_AGENT,
  'Referer': BASE_URL,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8'
};

/**
 * Obtiene los streams para una película o episodio de serie
 */
function getStreams(tmdbId, mediaType, season, episode) {
  console.log('[KimeraWeb] Fetching streams for:', mediaType, tmdbId, season, episode);

  // Para películas, la URL de búsqueda es diferente
  // Usamos TMDB para encontrar el contenido en Kimera
  const searchUrl = mediaType === 'movie' 
    ? `${BASE_URL}/movies?q=${tmdbId}`
    : `${BASE_URL}/series?q=${tmdbId}`;

  // Intentamos buscar por TMDB ID primero
  return searchByTmdbId(tmdbId, mediaType, season, episode);
}

/**
 * Busca contenido por TMDB ID en Kimera
 */
function searchByTmdbId(tmdbId, mediaType, season, episode) {
  const searchUrl = mediaType === 'movie' 
    ? `${BASE_URL}/movies`
    : `${BASE_URL}/series`;

  return axios.get(searchUrl, { headers })
    .then(function(response) {
      const $ = cheerio.load(response.data);
      
      // Buscamos enlaces que contengan el slug del contenido
      const links = [];
      $('a[href*="/movies/"], a[href*="/series/"]').each(function(i, el) {
        const href = $(el).attr('href');
        if (href && !href.endsWith('/movies/') && !href.endsWith('/series/')) {
          links.push(href);
        }
      });
      
      if (links.length === 0) {
        console.log('[KimeraWeb] No links found on search page');
        return [];
      }
      
      // Intentamos obtener el primer resultado
      const firstLink = links[0];
      const detailUrl = firstLink.startsWith('http') ? firstLink : `${BASE_URL}${firstLink}`;
      
      return getWatchPageStreams(detailUrl, mediaType, season, episode);
    })
    .catch(function(error) {
      console.error('[KimeraWeb] Search error:', error.message);
      return [];
    });
}

/**
 * Obtiene los streams de la página de watch
 */
function getWatchPageStreams(detailUrl, mediaType, season, episode) {
  // Construir la URL de watch
  let watchUrl;
  if (mediaType === 'movie') {
    watchUrl = detailUrl.replace(/\/movies\/([^/]+)$/, '/movies/$1/watch');
  } else {
    // Para series, necesitamos encontrar el episodio específico
    watchUrl = detailUrl.replace(/\/series\/([^/]+)$/, '/series/$1');
  }

  return axios.get(watchUrl, { headers })
    .then(function(response) {
      const html = response.data;
      const $ = cheerio.load(html);
      
      // Kimera usa un JSON en los scripts con toda la información
      let titleData = null;
      let playbackData = null;
      
      $('script').each(function(i, el) {
        const content = $(el).html();
        if (content && content.includes('"title"') && content.includes('"playback"')) {
          try {
            // Intentamos parsear como JSON
            const jsonMatch = content.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
              const data = JSON.parse(jsonMatch[0]);
              titleData = data.title || data.item;
              playbackData = data.playback || (data.title && data.title.playback_categories);
            }
          } catch (e) {
            console.log('[KimeraWeb] JSON parse error:', e.message);
          }
        }
      });

      // Fallback: extraer de meta tags si no hay JSON
      if (!titleData) {
        titleData = {
          name: $('meta[property="og:title"]').attr('content') || $('title').text().split(' | ')[0],
          description: $('meta[property="og:description"]').attr('content') || $('meta[name="description"]').attr('content'),
          cover_url: $('meta[property="og:image"]').attr('content'),
          type: mediaType === 'movie' ? 'movie' : 'series'
        };
      }

      // Si es serie, necesitamos buscar el episodio específico
      if (mediaType === 'tv' && season && episode) {
        return getEpisodeStreams(detailUrl, season, episode, titleData);
      }

      return extractStreamsFromData(titleData, playbackData, mediaType);
    })
    .catch(function(error) {
      console.error('[KimeraWeb] Watch page error:', error.message);
      return [];
    });
}

/**
 * Obtiene streams para un episodio específico de una serie
 */
function getEpisodeStreams(detailUrl, season, episode, titleData) {
  // Construir la URL del episodio
  // Formato: /series/{slug}/watch/{id}/season-{n}/episode-{n}
  const slug = detailUrl.match(/\/series\/([^/]+)/)?.[1];
  
  if (!slug) {
    console.log('[KimeraWeb] Could not extract slug from URL');
    return [];
  }

  // Intentamos obtener la página principal de la serie para encontrar el episodio
  return axios.get(detailUrl, { headers })
    .then(function(response) {
      const $ = cheerio.load(response.data);
      
      // Buscar enlaces de episodios
      const episodeLinks = [];
      $('a[href*="season"]').each(function(i, el) {
        const href = $(el).attr('href');
        if (href && href.includes(`season-${season}`) && href.includes(`episode-${episode}`)) {
          episodeLinks.push(href.startsWith('http') ? href : `${BASE_URL}${href}`);
        }
      });

      if (episodeLinks.length === 0) {
        console.log(`[KimeraWeb] No episode found for S${season}E${episode}`);
        return [];
      }

      // Tomamos el primer enlace encontrado
      const episodeUrl = episodeLinks[0];
      
      return axios.get(episodeUrl, { headers })
        .then(function(response) {
          const html = response.data;
          const $ = cheerio.load(html);
          
          let episodeData = null;
          let playbackData = null;
          
          $('script').each(function(i, el) {
            const content = $(el).html();
            if (content && content.includes('"title"') && content.includes('"playback"')) {
              try {
                const jsonMatch = content.match(/\{[\s\S]*\}/);
                if (jsonMatch) {
                  const data = JSON.parse(jsonMatch[0]);
                  episodeData = data.title || data.item;
                  playbackData = data.playback || (data.title && data.title.playback_categories);
                }
              } catch (e) {
                console.log('[KimeraWeb] Episode JSON parse error:', e.message);
              }
            }
          });

          if (!episodeData) {
            episodeData = {
              name: $('meta[property="og:title"]').attr('content') || $('title').text().split(' | ')[0],
              description: $('meta[property="og:description"]').attr('content'),
              cover_url: $('meta[property="og:image"]').attr('content'),
              type: 'episode'
            };
          }

          return extractStreamsFromData(episodeData, playbackData, 'tv');
        });
    })
    .catch(function(error) {
      console.error('[KimeraWeb] Episode streams error:', error.message);
      return [];
    });
}

/**
 * Extrae los streams del objeto de datos
 */
function extractStreamsFromData(titleData, playbackData, mediaType) {
  const streams = [];
  
  // Determinar los datos de playback
  const playbackCategories = playbackData || 
    (titleData && titleData.playback_categories) || [];

  if (!playbackCategories || playbackCategories.length === 0) {
    console.log('[KimeraWeb] No playback categories found');
    return streams;
  }

  playbackCategories.forEach(function(category) {
    const categoryName = category.name || 'Default';
    const playbackOptions = category.playback_options || [];

    playbackOptions.forEach(function(option) {
      if (option.url && option.ready && !option.failed) {
        const videoUrl = option.url;
        const optionName = option.name || categoryName;
        
        // La URL de video en Kimera es un m3u8 directo
        streams.push({
          name: 'Kimera Web',
          title: `${optionName} - ${titleData.name || 'Stream'}`,
          url: videoUrl,
          quality: 'Auto',
          headers: {
            'Referer': BASE_URL,
            'User-Agent': USER_AGENT,
            'Origin': BASE_URL
          },
          subtitles: extractSubtitles(option.subtitles || [])
        });
      }
    });
  });

  // Si no encontramos streams en playback_categories, buscar en el HTML directamente
  if (streams.length === 0) {
    console.log('[KimeraWeb] Trying direct m3u8 search in page');
  }

  return streams;
}

/**
 * Extrae subtítulos del array
 */
function extractSubtitles(subtitles) {
  return subtitles.map(function(sub) {
    return {
      url: sub.url,
      language: sub.display_name || sub.language_code,
      isDefault: sub.is_default || false
    };
  });
}

module.exports = { getStreams };
