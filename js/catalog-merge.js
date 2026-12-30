"use strict";

(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory;
  else root.createCatalogMergeTools = factory;
})(typeof globalThis === "object" ? globalThis : this, function createCatalogMergeTools(requestApi) {
  function normalizeMergeTitle(title) {
    return String(title || "")
      .normalize("NFD")
      .replace(/[\/|]+/gu, " es ")
      .replace(/\p{Diacritic}/gu, "")
      .toLocaleLowerCase("hu")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim()
      .replace(/^(?:a|az|the|an)\s+/u, "");
  }

  function mergeTitleYearMatches(source, target, inferredYear = "") {
    const sourceYear = source.year || inferredYear;
    return !sourceYear || !target.year || sourceYear === target.year;
  }

  function mergeTitlesMatch(left, right) {
    const first = normalizeMergeTitle(left);
    const second = normalizeMergeTitle(right);
    if (!first || !second) return false;
    if (first === second) return true;
    if (Math.min(first.length, second.length) < 5 ||
        Math.abs(first.length - second.length) > 1) return false;
    let firstIndex = 0;
    let secondIndex = 0;
    let differences = 0;
    while (firstIndex < first.length && secondIndex < second.length) {
      if (first[firstIndex] === second[secondIndex]) {
        firstIndex++;
        secondIndex++;
        continue;
      }
      if (++differences > 1) return false;
      if (first.length > second.length) firstIndex++;
      else if (second.length > first.length) secondIndex++;
      else {
        firstIndex++;
        secondIndex++;
      }
    }
    return differences + Number(firstIndex < first.length || secondIndex < second.length) === 1;
  }

  function getMergeTitleMatchScore(film, titleVariants) {
    let bestScore = 0;
    for (const candidateTitle of [film.title, film.originalTitle]) {
      const candidate = normalizeMergeTitle(candidateTitle);
      if (!candidate) continue;
      for (const variant of titleVariants) {
        const title = normalizeMergeTitle(variant);
        if (!title) continue;
        const length = Math.min(title.length, 200);
        if (candidate === title) {
          bestScore = Math.max(bestScore, 1000 + length);
        } else if (Math.min(candidate.length, title.length) >= 5 &&
                   Math.abs(candidate.length - title.length) <= 1 &&
                   mergeTitlesMatch(candidate, title)) {
          bestScore = Math.max(bestScore, 700 + length);
        }
      }
    }
    return bestScore;
  }

  function cleanMergeSourceTitle(title) {
    let cleaned = String(title || "")
      .replace(/^\s*(?:old\s+video)\s*\d*\s*[-_:]?\s*/iu, "")
      .replace(/\s*-\s*(?:magyar\s+kisfilm)\b(?:\s+hun(?:garyfilms)?\b.*)?$/iu, "")
      .replace(/\s+(?:jó\s+minőség(?:ű)?|jó\s+minőségben)\s+(?:a\s+)?(?:videámon|videón)\b(?:\s*[-_:]\s*(?:hun(?:garyfilms)?))?\s*/iu, "")
      .replace(/\s+\d{4}[./-]\d{1,2}[./-]\d{1,2}\s*$/u, "")
      .replace(/[_.]+/g, " ").replace(/\s+/g, " ").trim();
    cleaned = cleaned
      .replace(/\s*[\[(]\s*(?:eredeti|original)\s*[\])]\s*$/iu, "");
    cleaned = cleaned
      .replace(/\s*-\s*(?:magyar\s+kisfilm)\b(?:\s+hun(?:garyfilms)?\b.*)?$/iu, "");
    cleaned = cleaned
      .replace(/\s+(?:jó\s+minőség(?:ű)?|jó\s+minőségben)\s+(?:a\s+)?(?:videámon|videón)\b(?:\s*[-_:]\s*(?:hun(?:garyfilms)?))?\s*/iu, "");
    cleaned = cleaned.replace(
      /(?:^|\s|[-–—:])(?:teljes\s+film|teljes|magyarul|eredeti|original|szinkronos|feliratos|hun(?:garyfilms)?|hf|eng|1080p|720p|480p|2160p|4k|web[- ]?dl|web[- ]?rip|nf|netflix|hdtv|blu[- ]?ray|bdrip|x264|x265|hevc)\b.*$/iu,
      ""
    );
    return cleaned.replace(/[\s!?.:;,_–—-]+$/u, "").trim();
  }

  function getMergeTitleAliases(title) {
    const cleaned = cleanMergeSourceTitle(title);
    const aliases = [cleaned, title].filter(Boolean);
    const titleOnly = cleaned
      .replace(/^\s*reszkessetek\s+betörők\s+1\s+/iu, "Reszkessetek betörők ")
      .replace(/\s+(?:1|i)\s*$/iu, "")
      .trim();
    if (titleOnly && titleOnly !== cleaned) aliases.push(titleOnly);
    const segments = cleaned.split(/\s*[\/|]\s*/u).filter(Boolean);
    if (segments.length > 1) {
      aliases.push(...segments);
      const leadingWords = segments[0].match(/[\p{L}\p{N}]+/gu) || [];
      for (let start = 1; start <= leadingWords.length - 2; start++) {
        aliases.push(leadingWords.slice(start).join(" "));
      }
    }
    return [...new Set(aliases.map((value) => value.trim()).filter(Boolean))];
  }

  function getMergeSearchQueries(aliases) {
    return [...new Set(aliases.map((value) => value.trim()).filter(Boolean))];
  }

  function getMergeTypoSearchQueries(aliases) {
    const title = aliases[0] || "";
    const words = title.match(/[\p{L}\p{N}]+/gu) || [];
    const queries = [];
    for (const word of words) {
      if (word.length < 5 || word.length > 16) continue;
      for (let index = 1; index < word.length - 1; index++) {
        const corrected = `${word.slice(0, index)}${word.slice(index + 1)}`;
        queries.push(title.replace(word, corrected));
      }
    }
    return [...new Set(queries.map((value) => value.trim()).filter(Boolean))];
  }

  function mergeRomanSeason(value) {
    if (/^\d+$/.test(value)) return Number(value);
    const roman = value.toUpperCase();
    if (!/^(?=.)M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(roman)) {
      return NaN;
    }
    const values = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
    let total = 0;
    for (let index = 0; index < roman.length; index++) {
      total += values[roman[index]] < (values[roman[index + 1]] || 0)
        ? -values[roman[index]] : values[roman[index]];
    }
    return total;
  }

  function parseMergeEpisodeTitle(title) {
    const normalized = String(title || "").replace(/_+/g, " ").replace(/\s+/g, " ").trim();
    const labeledEpisode = normalized.match(
      /^(.*?)\s*(?:[-–—:]\s*)?(?:(\d{1,3}|[ivxlcdm]+)\s*\.?\s*(?:évad|evad|season)\s*)?(\d{1,4})\s*\.?\s*(?:rész|resz|epizód|epizod|episode)\b\s*$/i
    );
    const numberedSeasonEpisode = normalized.match(
      /^(.*?)\s*(?:[-–—:]\s*)?(\d{1,3}|[ivxlcdm]+)\s*\.?\s*(?:évad|evad|season)\s*(\d{1,4})\s*\.?\s*$/i
    );
    const standardEpisode = normalized.match(/^(.*?)\s*(?:[-–—:]\s*)?S(\d{1,3})\s*E(\d{1,4})\b/i);
    const compactEpisode = normalized.match(/^(.*?)\s*(?:[-–—:]\s*)?(\d{1,3})x(\d{1,4})\b/i);
    const match = labeledEpisode || numberedSeasonEpisode || standardEpisode || compactEpisode;
    if (!match) return null;
    const titleName = match[1]
      .replace(/[\s.,:;_-]+$/u, "").trim()
      .replace(/^Renivideo/i, "").trim();
    const seasonNumber = labeledEpisode
      ? mergeRomanSeason(labeledEpisode[2] || "1")
      : numberedSeasonEpisode
        ? mergeRomanSeason(numberedSeasonEpisode[2])
        : Number(standardEpisode ? standardEpisode[2] : compactEpisode[2]);
    const episodeNumber = Number(labeledEpisode
      ? labeledEpisode[3]
      : numberedSeasonEpisode ? numberedSeasonEpisode[3]
        : standardEpisode ? standardEpisode[3] : compactEpisode[3]);
    if (!titleName || !Number.isSafeInteger(seasonNumber) || seasonNumber < 0 || seasonNumber > 1000 ||
        !Number.isSafeInteger(episodeNumber) || episodeNumber < 1 || episodeNumber > 10000) return null;
    return { title: titleName, seasonNumber, episodeNumber };
  }

  function parseMergeTitleYear(title) {
    const value = String(title || "");
    const match = value.match(
      /^(.*?)(?:\s*[\[(]\s*|[\s._-]+)((?:18|19|20)\d{2})(?:\s*[\])])?(?:[\s._-]+(?:2160p|1080p|720p|480p|4k|web[- .]?dl|web[- .]?rip|blu[- .]?ray|bdrip|hdtv|x264|x265|hevc|hun|eng)\b.*)?\s*$/iu
    ) || value.match(
      /^(.*?)\s+((?:18|19|20)\d{2})(?:\s+.*)?$/iu
    );
    return match && match[1].trim()
      ? { title: match[1].trim(), year: match[2] || match[0].match(/(18|19|20)\d{2}/u)?.[0] || "" }
      : null;
  }

  function parseMergeSeriesEpisodeTitle(title) {
    const normalized = String(title || "").replace(/_+/g, " ").replace(/\s+/g, " ").trim();
    const parts = normalized.match(/^(.{2,100}?)\s+[\/|]\s+(.{2,250})$/u);
    if (!parts) return null;
    const seriesTitle = parts[1].trim();
    let episodeTitle = parts[2].trim();
    let seasonNumber = null;
    let episodeNumber = null;
    let hasExplicitCoordinates = false;
    const labeled = episodeTitle.match(
      /^(?:(\d{1,3}|[ivxlcdm]+)\s*\.?\s*(?:évad|evad|season)\s*)?(\d{1,4})\s*\.?\s*(?:rész|resz|epizód|epizod|episode)\s*[:–—-]?\s*(.*)$/iu
    );
    const standard = episodeTitle.match(/^S(\d{1,3})\s*E(\d{1,4})\s*[:–—-]?\s*(.*)$/iu);
    const compact = episodeTitle.match(/^(\d{1,3})x(\d{1,4})\s*[:–—-]?\s*(.*)$/iu);
    const chapter = episodeTitle.match(
      /^(\d{1,4})\s*\.?\s*(?:fejezet|chapter)\s*[:–—-]?\s*(.*)$/iu
    );
    if (labeled || standard || compact) {
      const match = labeled || standard || compact;
      seasonNumber = labeled
        ? mergeRomanSeason(labeled[1] || "1")
        : Number(standard ? standard[1] : compact[1]);
      episodeNumber = Number(labeled
        ? labeled[2] : standard ? standard[2] : compact[2]);
      episodeTitle = match[3].trim();
      hasExplicitCoordinates = true;
    } else if (chapter) {
      seasonNumber = 1;
      episodeNumber = Number(chapter[1]);
      episodeTitle = chapter[2].trim();
      hasExplicitCoordinates = true;
    }
    if (!seriesTitle || !episodeTitle || episodeTitle.length > 250 ||
        (hasExplicitCoordinates &&
          (!Number.isSafeInteger(seasonNumber) || seasonNumber < 0 || seasonNumber > 1000 ||
           !Number.isSafeInteger(episodeNumber) || episodeNumber < 1 || episodeNumber > 10000))) {
      return null;
    }
    return { title: seriesTitle, episodeTitle, seasonNumber, episodeNumber, hasExplicitCoordinates };
  }

  async function findMergeEpisodeCoordinates(target, episode, cache) {
    if (!cache.has(target.key)) {
      cache.set(target.key, (async () => {
        const details = await requestApi(`/details/tv/${encodeURIComponent(target.tmdbId)}`);
        return (details.seasons || [])
          .filter((season) => Number.isSafeInteger(Number(season.seasonNumber)) &&
            Number(season.seasonNumber) >= 0)
          .map((season) => ({
            seasonNumber: Number(season.seasonNumber),
            episodeCount: Math.max(
              Number(season.episodeCount) || 0,
              (season.episodes || []).length
            ),
            episodes: season.episodes || []
          }));
      })());
    }
    const seasons = await cache.get(target.key);
    if (episode.hasExplicitCoordinates) {
      const season = seasons.find((item) => item.seasonNumber === episode.seasonNumber);
      if (!season) return null;
      const seasonKey = `${target.key}:${season.seasonNumber}`;
      if (!target.isCustom && !cache.has(seasonKey)) {
        cache.set(seasonKey, requestApi(
          `/details/tv/${encodeURIComponent(target.tmdbId)}/seasons/${encodeURIComponent(season.seasonNumber)}`
        ).then((result) => result.episodes || []));
      }
      const episodes = target.isCustom ? season.episodes : await cache.get(seasonKey);
      return episodes.some((item) => Number(item.episodeNumber) === episode.episodeNumber)
        ? { seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber }
        : null;
    }
    const episodesBySeason = [];
    for (let index = 0; index < seasons.length; index += 3) {
      const seasonBatch = await Promise.all(seasons.slice(index, index + 3).map(async (season) => {
        if (target.isCustom || season.episodeCount === 0) return season;
        const seasonKey = `${target.key}:${season.seasonNumber}`;
        if (!cache.has(seasonKey)) {
          cache.set(seasonKey, requestApi(
            `/details/tv/${encodeURIComponent(target.tmdbId)}/seasons/${encodeURIComponent(season.seasonNumber)}`
          ).then((result) => result.episodes || []));
        }
        return { ...season, episodes: await cache.get(seasonKey) };
      }));
      episodesBySeason.push(...seasonBatch);
    }
    const name = normalizeMergeTitle(episode.episodeTitle);
    const matches = episodesBySeason.flatMap((season) => season.episodes
      .filter((item) => [item.name, item.originalName].some((candidate) =>
        normalizeMergeTitle(candidate) === name))
      .map((item) => ({
        seasonNumber: season.seasonNumber,
        episodeNumber: Number(item.episodeNumber)
      })));
    return matches.length === 1 ? matches[0] : null;
  }


  async function planCatalogMerges(adminCatalogTitles, onProgress = () => {}) {
    const sources = adminCatalogTitles.filter((film) => !film.posterPath && !film.backdropPath);
    const searchCache = new Map();
    const episodeCache = new Map();
    const plan = [];
    const skipped = [];
    async function lookupSearchResults(query) {
      const cacheKey = query.toLocaleLowerCase("hu").trim();
      if (!searchCache.has(cacheKey)) {
        const results = [];
        let totalPages = 1;
        for (let page = 1; page <= Math.min(totalPages, 3); page++) {
          onProgress({ stage: "query", query, page });
          const result = await requestApi(`/search?query=${encodeURIComponent(query)}&page=${page}`);
          results.push(...result.results);
          totalPages = Number(result.totalPages) || 1;
        }
        searchCache.set(cacheKey, results);
      }
      return searchCache.get(cacheKey);
    }
    for (let index = 0; index < sources.length; index++) {
      const source = sources[index];
      onProgress({ stage: "search", current: index + 1, total: sources.length, title: source.title });
      const episode = source.isCustom ? parseMergeEpisodeTitle(source.title) : null;
      const namedEpisode = source.isCustom && source.mediaType === "movie" && !episode
        ? parseMergeSeriesEpisodeTitle(source.title) : null;
      const titleYear = parseMergeTitleYear(source.title);
      const yearConflict = Boolean(source.year && titleYear && source.year !== titleYear.year);
      const sourceYear = source.year || titleYear?.year || "";
      const sourceLooksLikeMovie = /\b(?:teljes(?:\s+film)?|feature\s+film)\b/iu.test(source.title);
      const seriesTitleAttachment = source.isCustom && source.mediaType === "movie" &&
        !sourceLooksLikeMovie &&
        !episode && !namedEpisode && !titleYear;
      const targetMediaTypes = episode || namedEpisode
        ? ["tv"]
        : source.isCustom && source.mediaType === "movie" && !sourceLooksLikeMovie
          ? ["tv", "movie"] : [source.mediaType];
      const sourceTitleAliases = namedEpisode
        ? [namedEpisode.title]
        : getMergeTitleAliases(source.title);
      const cleanedSourceTitle = cleanMergeSourceTitle(source.title);
      const cleanedSourceSegments = cleanedSourceTitle.split(/\s*[\/|]\s*/u).filter(Boolean);
      const primaryTitleVariants = namedEpisode
        ? [namedEpisode.title]
        : [episode?.title, namedEpisode?.title, titleYear?.title,
            cleanedSourceSegments[0] || cleanedSourceTitle].filter(Boolean);
      const titleVariants = new Set([
        ...primaryTitleVariants,
        ...(source.isCustom ? sourceTitleAliases : [])
      ].filter(Boolean));
      const searchTitle = (episode?.title || namedEpisode?.title || titleYear?.title ||
        cleanMergeSourceTitle(source.title) || source.title)
        .replace(/_+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80).trim();
      const searchTitles = [
        ...getMergeSearchQueries(sourceTitleAliases),
        ...(episode ? [episode.title] : []),
        ...(namedEpisode ? [namedEpisode.title] : []),
        ...(titleYear ? [titleYear.title] : []),
        searchTitle
      ].map((title) => title.replace(/_+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80).trim())
        .filter(Boolean);
      if (seriesTitleAttachment || namedEpisode) {
        const tokens = searchTitle.match(/[\p{L}\p{N}]+/gu) || [];
        for (let length = tokens.length - 1; length >= 2; length--) {
          searchTitles.push(tokens.slice(0, length).join(" "));
        }
      }
      const searchTypes = targetMediaTypes;
      const candidates = new Map();
      const addCandidate = (film) => {
        const titleScore = getMergeTitleMatchScore(film, titleVariants);
        const primaryTitleScore = getMergeTitleMatchScore(film, primaryTitleVariants);
        const preferredTitleScore = primaryTitleScore
          ? primaryTitleScore + 100
          : titleScore;
        const crossTypeTitleMatch = film.mediaType !== source.mediaType && !episode && !namedEpisode;
        if (crossTypeTitleMatch && (!seriesTitleAttachment ||
            normalizeMergeTitle(cleanMergeSourceTitle(source.title)) !== normalizeMergeTitle(film.title))) return;
        const exactPrimaryMatch = primaryTitleScore >= 1000;
        const yearDifference = sourceYear && film.year
          ? Math.abs(Number(sourceYear) - Number(film.year))
          : null;
        const yearCompatible = !yearConflict && mergeTitleYearMatches(source, film, sourceYear);
        const relaxedYearMatch = exactPrimaryMatch &&
          yearDifference !== null &&
          yearDifference === 1 &&
          Number(film.year) <= Number(sourceYear) &&
          sourceLooksLikeMovie;
        if (film.key !== source.key && searchTypes.includes(film.mediaType) &&
            ((film.posterPath || film.backdropPath) ||
              preferredTitleScore >= 1000) &&
            (preferredTitleScore >= 1000 || (preferredTitleScore >= 700 && sourceYear && film.year &&
              String(sourceYear) === String(film.year))) &&
            (yearCompatible || relaxedYearMatch)) {
          const score = preferredTitleScore + (yearCompatible ? 0 : -50) +
            (yearDifference === 0 ? 10 : 0);
          const previous = candidates.get(film.key);
          if (!previous || score > previous.score) {
            candidates.set(film.key, { film, score, primaryTitleScore });
          }
        }
      };
      for (const film of adminCatalogTitles) addCandidate(film);
      for (const query of getMergeSearchQueries(searchTitles).slice(0, 8)) {
        const searchResults = await lookupSearchResults(query);
        for (const film of searchResults) addCandidate(film);
      }
      if (!candidates.size) {
        for (const query of getMergeTypoSearchQueries(sourceTitleAliases).slice(0, 12)) {
          const searchResults = await lookupSearchResults(query);
          for (const film of searchResults) addCandidate(film);
          if (candidates.size) break;
        }
      }
      if (namedEpisode) {
        const seriesCandidates = [...candidates.values()]
          .filter((candidate) => candidate.film.mediaType === "tv");
        if (seriesCandidates.length) {
          candidates.clear();
          for (const candidate of seriesCandidates) candidates.set(candidate.film.key, candidate);
        }
      }
      const primaryCandidates = [...candidates.values()]
        .filter((candidate) => candidate.primaryTitleScore > 0);
      if (primaryCandidates.length) {
        candidates.clear();
        for (const candidate of primaryCandidates) candidates.set(candidate.film.key, candidate);
      }
      const rankedCandidates = [...candidates.values()]
        .sort((left, right) => right.score - left.score);
      const bestCandidates = rankedCandidates.length
        ? rankedCandidates.filter((candidate) => candidate.score === rankedCandidates[0].score)
        : [];
      if (bestCandidates.length === 1) {
        const target = bestCandidates[0].film;
        let resolvedEpisode = episode;
        if (namedEpisode || episode) {
          try {
            resolvedEpisode = await findMergeEpisodeCoordinates(target, namedEpisode || {
              ...episode,
              hasExplicitCoordinates: true
            }, episodeCache);
          } catch (error) {
            skipped.push({
              title: source.title,
              reason: `az epizód TMDB-ellenőrzése sikertelen: ${error.message}`
            });
            onProgress({ stage: "skipped", title: source.title, reason: "sikertelen epizódellenőrzés" });
            continue;
          }
          if (!resolvedEpisode) {
            skipped.push({
              title: source.title,
              reason: "a sorozat megtalálható, de az epizód címe vagy száma nem egyezik egyértelműen"
            });
            onProgress({ stage: "skipped", title: source.title, reason: "nem egyértelmű epizód" });
            continue;
          }
        }
        plan.push({
          source,
          target,
          episode: resolvedEpisode,
          seriesTitleAttachment: seriesTitleAttachment || Boolean(namedEpisode && resolvedEpisode),
          episodeTitle: namedEpisode?.episodeTitle || "",
          inferredYear: sourceYear
        });
        onProgress({ stage: "matched", title: source.title, target: target.title });
      } else if (bestCandidates.length > 1) {
        skipped.push({ title: source.title, reason: "több mentett vagy TMDB-képes találat" });
        onProgress({ stage: "skipped", title: source.title, reason: "több egyenrangú találat" });
      } else {
        skipped.push({ title: source.title, reason: "nincs biztonságos képes címegyezés" });
        onProgress({ stage: "skipped", title: source.title, reason: "nincs biztonságos címegyezés" });
      }
    }
    return { plan, skipped, total: sources.length };
  }

  return { parseMergeEpisodeTitle, parseMergeSeriesEpisodeTitle, findMergeEpisodeCoordinates, planCatalogMerges };
});
