import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

process.env.MEDIA_MANAGER_TEST = "1";
const service = await import(`./torrent-job-service.mjs?test=${Date.now()}`);

test("parses AniList aired episode progress", () => {
  assert.deepEqual(service.aniListAiringProgress({
    status: "RELEASING",
    episodes: null,
    nextAiringEpisode: { airingAt: 2, episode: 5 },
    airingSchedule: { nodes: [1, 2, 3, 4].map((episode) => ({ airingAt: 1, episode })) },
  }), {
    airedEpisodes: 4,
    knownEpisodeNumbers: [1, 2, 3, 4],
    episodeCountSource: "anilist-airing-schedule",
    airing: true,
    episodeProgressError: "",
  });
});

test("recognizes a completed AniList schedule as final", () => {
  assert.equal(service.aniListAiringProgress({
    status: "FINISHED",
    episodes: 19,
    nextAiringEpisode: null,
    airingSchedule: { nodes: [{ airingAt: 1, episode: 19 }] },
  }).airing, false);
});

test("computes only the AniList episodes missing from the library", () => {
  const category = { episodeNumbers: [1, 2, 3, 4], episodeCount: 4 };
  assert.deepEqual(service.missingEpisodesForCategory(category, 5), { known: true, missing: [5] });
  assert.deepEqual(service.missingEpisodesForCategory(category, null, [1, 2, 3, 4, 5]), { known: true, missing: [5] });
  assert.deepEqual(service.missingEpisodesForCategory(category, null, [1, 2, 3, 4]), { known: true, missing: [] });
});

test("prefers a matching season batch and rejects another season", () => {
  const source = { title: "The 100 Girlfriends Who Really Really Really Really Really Love You" };
  const batch = service.rankReleaseCandidate({
    provider: "nyaa",
    title: "The 100 Girlfriends Who Really Really Really Really Really Love You Season 3 batch",
    magnet: "magnet:?xt=urn:btih:batch",
  }, source, "Season 3", [5, 6]);
  const wrongSeason = service.rankReleaseCandidate({
    provider: "nyaa",
    title: "The 100 Girlfriends Who Really Really Really Really Really Love You S02E05",
    magnet: "magnet:?xt=urn:btih:wrong",
  }, source, "Season 3", [5]);
  assert.deepEqual(batch.coveredEpisodes, [5, 6]);
  assert.equal(wrongSeason, null);
});

test("rejects a standalone release with an unseasoned episode number", () => {
  const candidate = service.rankReleaseCandidate({
    provider: "nyaa",
    title: "[SubsPlease] Re Zero kara Hajimeru Isekai Seikatsu - 77 (720p) [E00DF851].mkv",
    magnet: "magnet:?xt=urn:btih:wrong-episode",
  }, { title: "Re: Zero" }, "Season 4", [12]);
  assert.equal(candidate, null);
  assert.deepEqual(service.releaseCoverage(
    { title: "[SubsPlease] Re Zero kara Hajimeru Isekai Seikatsu - 77 (720p) [E00DF851].mkv" },
    "Season 4",
  ).episodes, [77]);
});

test("does not treat a season volume as a complete-season torrent", () => {
  const candidate = service.rankReleaseCandidate({
    provider: "nyaa",
    title: "[PMR] Re ZERO Starting Life in Another World Season 4 Vol.1 JPN",
    magnet: "magnet:?xt=urn:btih:volume-1",
  }, { title: "Re: Zero" }, "Season 4", [12]);
  assert.equal(candidate, null);
  assert.equal(service.releaseCoverage({
    title: "[PMR] Re ZERO Starting Life in Another World Season 4 Vol.1 JPN",
  }, "Season 4").batchLike, false);
});

test("keeps SeaDex media and torrent seasons aligned", () => {
  assert.equal(service.mediaMatchesRequestedSeason({
    title: { english: "Re:ZERO -Starting Life in Another World-" },
  }, "Season 4"), false);
  assert.equal(service.mediaMatchesRequestedSeason({
    title: { english: "Re:ZERO -Starting Life in Another World- Season 4" },
  }, "Season 4"), true);
  assert.equal(service.seaDexTorrentToItem({
    infoHash: "0123456789abcdef0123456789abcdef01234567",
    files: [{ name: "Re ZERO - S01E12.mkv" }],
  }, { alID: 189046 }, { title: { english: "Re:ZERO" } }, "Season 4"), null);
});

test("accepts a single torrent for one missing episode", () => {
  const candidate = service.rankReleaseCandidate({
    provider: "nyaa",
    title: "The 100 Girlfriends Who Really Really Really Really Really Love You S03E05 1080p",
    magnet: "magnet:?xt=urn:btih:episode5",
  }, { title: "The 100 Girlfriends Who Really Really Really Really Really Love You" }, "Season 3", [5]);
  assert.deepEqual(candidate.coveredEpisodes, [5]);
});

test("recognizes dual-audio single episodes with a season suffix", () => {
  const candidate = service.rankIndividualReleaseCandidate({
    provider: "nyaa",
    title: "Example Show S03E05 1080p Dual Audio (Example Show Season 3)",
    dualAudio: true,
    magnet: "magnet:?xt=urn:btih:dual-season-suffix",
  }, { title: "Example Show" }, "Season 3", 5);
  assert.deepEqual(candidate?.coveredEpisodes, [5]);
});

test("requires dual audio when an eligible dual-audio release exists", () => {
  const source = { title: "Example Show" };
  const nonDual = service.rankReleaseCandidate({
    provider: "nyaa",
    title: "Example Show S03E05 1080p",
    seeders: 999,
    magnet: "magnet:?xt=urn:btih:nondual",
  }, source, "Season 3", [5]);
  const dual = service.rankReleaseCandidate({
    provider: "seadex",
    title: "Example Show S03E05 1080p Dual Audio",
    dualAudio: true,
    seeders: 1,
    magnet: "magnet:?xt=urn:btih:dual",
  }, source, "Season 3", [5]);
  assert.equal(nonDual?.dualAudio, false);
  assert.equal(dual?.dualAudio, true);
  assert.equal(service.betterReleaseCandidate(dual, nonDual), true);
  assert.equal(service.betterReleaseCandidate(nonDual, dual), false);
});

test("prefers the faster eligible dual-audio release", () => {
  const source = { title: "Example Show" };
  const slow = service.rankIndividualReleaseCandidate({
    provider: "nyaa",
    title: "Example Show S03E05 1080p Dual Audio",
    dualAudio: true,
    seeders: 0,
    magnet: "magnet:?xt=urn:btih:slow",
  }, source, "Season 3", 5);
  const fast = service.rankIndividualReleaseCandidate({
    provider: "nyaa",
    title: "Example Show S03E05 1080p Dual Audio",
    dualAudio: true,
    seeders: 8,
    magnet: "magnet:?xt=urn:btih:fast",
  }, source, "Season 3", 5);
  assert.equal(service.betterReleaseCandidate(fast, slow), true);
  assert.equal(service.betterReleaseCandidate(slow, fast), false);
});

test("availability tiers reject zero-seeder tracker releases when a seeded candidate exists", () => {
  assert.equal(service.releaseAvailabilityTier({ provider: "nyaa", seeders: 0, magnet: "magnet:?xt=urn:btih:dead" }), 0);
  assert.equal(service.releaseAvailabilityTier({ provider: "seadex", seeders: 0, magnet: "magnet:?xt=urn:btih:seadex" }), 1);
  assert.equal(service.releaseAvailabilityTier({ provider: "nyaa", seeders: 24, magnet: "magnet:?xt=urn:btih:healthy" }), 2);
  const source = { title: "Example Show" };
  const stalled = service.rankIndividualReleaseCandidate({
    provider: "nyaa",
    title: "Example Show S03E05 1080p Dual Audio",
    dualAudio: true,
    seeders: 0,
    magnet: "magnet:?xt=urn:btih:dead",
  }, source, "Season 3", 5);
  const healthy = service.rankIndividualReleaseCandidate({
    provider: "nyaa",
    title: "Example Show S03E05 1080p Dual Audio",
    dualAudio: true,
    seeders: 24,
    magnet: "magnet:?xt=urn:btih:healthy",
  }, source, "Season 3", 5);
  assert.equal(service.betterReleaseCandidate(healthy, stalled), true);
});

test("maintenance runs overlap when they can touch the same source", () => {
  assert.equal(service.maintenanceRunsOverlap(
    { payload: { sourcePaths: ["Sources/Files/Anime/Hokkaido!.json"] } },
    { sourcePaths: ["Sources/Files/Anime/Hokkaido!.json"] },
  ), true);
  assert.equal(service.maintenanceRunsOverlap(
    { payload: { sourcePaths: ["Sources/Files/Anime/Hokkaido!.json"] } },
    { sourcePaths: ["Sources/Files/Anime/Domestic_Girlfriend.json"] },
  ), false);
  assert.equal(service.maintenanceRunsOverlap(
    { payload: {} },
    { sourcePaths: ["Sources/Files/Anime/Hokkaido!.json"] },
  ), true);
});

test("adds a compact title query for censored release titles", () => {
  const queries = service.releaseSearchQueries(
    { title: "Watari-kun's ****** Is About To Collapse" },
    "Season 1",
    [15],
  );
  assert.ok(queries.includes("Watari-kun About S01E15"));
});

test("extracts parenthesized release years without matching resolutions", () => {
  assert.equal(service.releaseYear("Yamishibai - Japanese Ghost Stories (2013) - Theatre of Darkness"), 2013);
  assert.equal(service.releaseYear("[Erai-raws] Butareba -The Story of a Man Turned into a Pig- Season 1 batch"), null);
  assert.equal(service.releaseYear("Show S01E01 [BDRip 1920x1080p x265]"), null);
  assert.equal(service.releaseYear(""), null);
});

test("rejects releases whose year conflicts with the show year", () => {
  const ghost = { title: "Ghost Stories", year: 2000 };
  const wrongShow = service.rankReleaseCandidate({
    provider: "nyaa",
    title: "Yamishibai - Japanese Ghost Stories (2013) - Theatre of Darkness S01E02 1080p",
    seeders: 9,
    magnet: "magnet:?xt=urn:btih:wrongshow",
  }, ghost, "Season 1", [2]);
  assert.equal(wrongShow, null);
  const sameShow = service.rankReleaseCandidate({
    provider: "nyaa",
    title: "Ghost Stories (2000) S01E02 1080p",
    seeders: 9,
    magnet: "magnet:?xt=urn:btih:rightshow",
  }, ghost, "Season 1", [2]);
  assert.ok(sameShow);
  const adjacentYear = service.rankReleaseCandidate({
    provider: "nyaa",
    title: "Ghost Stories (2001) S01E02 1080p",
    seeders: 9,
    magnet: "magnet:?xt=urn:btih:adjacent",
  }, ghost, "Season 1", [2]);
  assert.ok(adjacentYear);
  const noYear = service.rankReleaseCandidate({
    provider: "nyaa",
    title: "Ghost Stories S01E02 1080p",
    seeders: 9,
    magnet: "magnet:?xt=urn:btih:noyear",
  }, ghost, "Season 1", [2]);
  assert.ok(noYear);
  const unknownShowYear = service.rankReleaseCandidate({
    provider: "nyaa",
    title: "Ghost Stories (2013) S01E02 1080p",
    seeders: 9,
    magnet: "magnet:?xt=urn:btih:unknownyear",
  }, { title: "Ghost Stories" }, "Season 1", [2]);
  assert.ok(unknownShowYear);
});

test("rejects releases whose lead title names a different show", () => {
  const ghost = { title: "Ghost Stories", malTitle: "Ghost Stories", anilistTitle: "Gakkou no Kaidan" };
  assert.equal(service.releaseLeadTitleIdentifiesShow(
    "[HorribleSubs] Yami Shibai - Japanese Ghost Stories - Season 01 & 02 - [1080p]", ghost,
  ), false);
  assert.equal(service.releaseLeadTitleIdentifiesShow(
    "Boku ga Shinu dake no Hyakumonogatari | 100 Ghost Stories That Will Lead to My Own Death v01-03 (2024-2025) (Digital) (1r0n)", ghost,
  ), false);
  assert.equal(service.releaseLeadTitleIdentifiesShow("[EMBER] Dandadan - 17", { title: "DanDaDan" }), true);
  assert.equal(service.releaseLeadTitleIdentifiesShow(
    "Ace.of.Diamond.S01.1080p.BluRay.Remux.AVC.FLAC2.0-RUDY", { title: "Ace of the Diamond" },
  ), true);
  assert.equal(service.releaseLeadTitleIdentifiesShow("[Group] Gakkou no Kaidan - 01 [1080p]", ghost), true);
  assert.equal(service.releaseLeadTitleIdentifiesShow("", ghost), true);
  assert.equal(service.releaseLeadTitleIdentifiesShow("[HorribleSubs] Yami Shibai - 02 [1080p]", {}), true);
});

test("rankReleaseCandidate refuses wrong-show matches without a year hint", () => {
  const ghost = { title: "Ghost Stories", malTitle: "Ghost Stories", anilistTitle: "Gakkou no Kaidan", year: 2000 };
  const wrongShow = service.rankReleaseCandidate({
    provider: "nyaa",
    title: "[HorribleSubs] Yami Shibai - Japanese Ghost Stories - Season 01 & 02 - [1080p]",
    seeders: 40,
    torrentUrl: "https://nyaa.land/download/776270.torrent",
  }, ghost, "Season 1", [2]);
  assert.equal(wrongShow, null);
  const manga = service.rankReleaseCandidate({
    provider: "nyaa",
    title: "Boku ga Shinu dake no Hyakumonogatari | 100 Ghost Stories That Will Lead to My Own Death v01-03 (2024-2025) (Digital) (1r0n)",
    seeders: 12,
    torrentUrl: "https://nyaa.land/download/2054992.torrent",
  }, ghost, "Season 1", [3]);
  assert.equal(manga, null);
  const rightShow = service.rankReleaseCandidate({
    provider: "nyaa",
    title: "[Group] Ghost Stories - 02 [1080p]",
    seeders: 9,
    magnet: "magnet:?xt=urn:btih:rightshow",
  }, ghost, "Season 1", [2]);
  assert.ok(rightShow);
});

test("recognizes a standalone episode torrent and rejects a batch for per-episode mode", () => {
  const source = { title: "Example Show" };
  const single = service.rankIndividualReleaseCandidate({
    provider: "nyaa",
    title: "Example Show S03E05 1080p Dual Audio",
    dualAudio: true,
    magnet: "magnet:?xt=urn:btih:single",
  }, source, "Season 3", 5);
  const batch = service.rankIndividualReleaseCandidate({
    provider: "seadex",
    title: "Example Show Season 3 batch Dual Audio",
    dualAudio: true,
    magnet: "magnet:?xt=urn:btih:batch",
  }, source, "Season 3", 5);
  assert.deepEqual(single?.coveredEpisodes, [5]);
  assert.equal(batch, null);
});

test("splits a batch fallback into one target episode per torrent job", () => {
  const candidate = service.rankReleaseCandidate({
    provider: "seadex",
    title: "Example Show Season 3 batch Dual Audio",
    dualAudio: true,
    magnet: "magnet:?xt=urn:btih:batch",
  }, { title: "Example Show" }, "Season 3", [5, 6]);
  const plan = service.splitReleasePlanByEpisode(candidate, "Example Show Season 3", [5, 6], "Season 3");
  assert.deepEqual(plan.map((release) => release.targetEpisodes), [[5], [6]]);
  assert.deepEqual(plan.map((release) => release.magnet), ["magnet:?xt=urn:btih:batch", "magnet:?xt=urn:btih:batch"]);
});

test("collapses duplicate batch magnets before starting torrent jobs", () => {
  const plan = service.deduplicateReleasePlan([
    {
      provider: "seadex",
      title: "Example Show Season 3 batch",
      magnet: "magnet:?xt=urn:btih:batch",
      targetEpisodes: [5],
    },
    {
      provider: "seadex",
      title: "Example Show Season 3 batch",
      magnet: "magnet:?xt=urn:btih:batch",
      torrentUrl: "https://nyaa.si/download/42.torrent",
      targetEpisodes: [6],
    },
  ], "Season 3", [5, 6]);
  assert.equal(plan.length, 1);
  assert.deepEqual(plan[0].targetEpisodes, [5, 6]);
  assert.equal(plan[0].torrentUrl, "https://nyaa.si/download/42.torrent");
  assert.equal(service.releaseIdentity(plan[0]), "hash:batch");
});

test("derives a tracker torrent URL for SeaDex releases", () => {
  assert.equal(
    service.trackerTorrentUrl("https://nyaa.si/view/1686647"),
    "https://nyaa.land/download/1686647.torrent",
  );
  assert.equal(
    service.trackerTorrentUrl("https://www.nyaa.net/view/42/"),
    "https://nyaa.land/download/42.torrent",
  );
  assert.equal(
    service.trackerTorrentUrl("https://nyaa.si/download/42.torrent"),
    "https://nyaa.land/download/42.torrent",
  );
  assert.equal(service.trackerTorrentUrl("https://example.test/release/42"), "");
});

test("limits manifest artifacts to the selected missing episode", () => {
  const artifacts = service.selectArtifacts([
    { remotePath: "Show/S03E04.mp4", url: "https://example.test/4.mp4" },
    { remotePath: "Show/S03E05.mp4", url: "https://example.test/5.mp4" },
  ], { categoryName: "Season 3", seasonNumber: 3, targetEpisodes: [5] }, [
    { title: "Episode 04" },
  ]);
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].episode, 5);
});

test("accepts season-specific files that use S01 numbering inside a later-season folder", () => {
  const artifacts = service.selectArtifacts([
    { remotePath: "Show/Season 2/Show - S01E01.mp4", url: "https://example.test/season-2-episode-1.mp4" },
  ], { categoryName: "Season 2", seasonNumber: 2, targetEpisodes: [1] });
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].episode, 1);
});

test("assigns episode-less artifacts without duplicating an already parsed episode", () => {
  const artifacts = service.selectArtifacts([
    { remotePath: "Show/S03E05.mp4", url: "https://example.test/5.mp4" },
    { remotePath: "Show/part-without-number.mp4", url: "https://example.test/6.mp4" },
  ], { categoryName: "Season 3", seasonNumber: 3, targetEpisodes: [5, 6] });
  assert.deepEqual(artifacts.map((artifact) => artifact.episode), [5, 6]);
});

test("detects batch extras without flagging real episodes", () => {
  assert.equal(service.isExtraArtifact({ remotePath: "Hunter x Hunter (2011)/Season 1/Extras/[sam] Hunter x Hunter (2011) - NCED 01v2 [BD 1080p FLAC] [ED142E86].mkv" }), true);
  assert.equal(service.isExtraArtifact({ remotePath: "Hunter x Hunter (2011)/Season 1/Extras/[sam] Hunter x Hunter (2011) - NCOP 01v2 [BD 1080p FLAC] [01A23FBB].mkv" }), true);
  assert.equal(service.isExtraArtifact({ remotePath: "Show/Season 1/PV/Show - PV1.mkv" }), true);
  assert.equal(service.isExtraArtifact({ remotePath: "Hunter x Hunter (2011)/Season 1/[sam] Hunter x Hunter (2011) - 001v2 [BD 1080p FLAC] [5AE61C15].mkv" }), false);
  assert.equal(service.isExtraArtifact({ remotePath: "Show/S03E05.mp4" }), false);
  assert.equal(service.isExtraArtifact({ remotePath: "Extras/Season 1/Extras - 01.mkv" }), false);
  assert.equal(service.isExtraArtifact({}), false);
});

test("never selects batch extras as manifest episodes", () => {
  const artifacts = service.selectArtifacts([
    { remotePath: "Hunter x Hunter (2011)/Season 1/Extras/[sam] Hunter x Hunter (2011) - NCED 01v2 [BD 1080p FLAC] [ED142E86].mkv", url: "https://example.test/nced.mkv" },
    { remotePath: "Hunter x Hunter (2011)/Season 1/[sam] Hunter x Hunter (2011) - 001v2 [BD 1080p FLAC] [5AE61C15].mkv", url: "https://example.test/1.mkv" },
  ], { categoryName: "Season 1", seasonNumber: 1 });
  assert.equal(artifacts.length, 1);
  assert.equal(artifacts[0].episode, 1);
});

test("scopes episode filtering to linkable episodes without requiring stream urls", () => {
  const maintenance = { categoryName: "Season 1", seasonNumber: 1, targetEpisodes: [1, 2] };
  const artifacts = service.filterEpisodeArtifacts([
    { remotePath: "Hunter x Hunter (2011)/Season 1/Extras/[sam] Hunter x Hunter (2011) - NCED 01v2 [BD 1080p FLAC] [ED142E86].mkv", audioStreamCount: 1 },
    { remotePath: "Hunter x Hunter (2011)/Season 1/[sam] Hunter x Hunter (2011) - 001v2 [BD 1080p FLAC] [5AE61C15].mkv", audioStreamCount: 2 },
    { remotePath: "Hunter x Hunter (2011)/Season 1/[sam] Hunter x Hunter (2011) - 002v2 [BD 1080p FLAC] [9AA11C77].mkv", audioStreamCount: 2 },
    { remotePath: "Hunter x Hunter (2011)/Season 1/[sam] Hunter x Hunter (2011) - 003v2 [BD 1080p FLAC] [7BC22D88].mkv", audioStreamCount: 2 },
  ], maintenance);
  assert.deepEqual(artifacts.map((artifact) => artifact.audioStreamCount), [2, 2, 2]);
  assert.ok(artifacts.every((artifact) => !/NCED/.test(artifact.remotePath)));
  const parsed = service.filterEpisodeArtifacts([
    { remotePath: "Show/S01E01.mp4" },
    { remotePath: "Show/S01E03.mp4" },
  ], maintenance);
  assert.deepEqual(parsed.map((artifact) => artifact.remotePath), ["Show/S01E01.mp4"]);
});

test("resets the stall baseline when the download moves to the next file", () => {
  const job = { events: [] };
  service.recordEvent(job, { event: "progress", phase: "disk_download", remotePath: "Show/file-a.mkv", transferredBytes: 2100000000, totalBytes: 2100000000 });
  assert.equal(job.lastTransferBytes, 2100000000);
  job.lastTransferAt = 1;
  job.lastTransferFileAt = 1;
  service.recordEvent(job, { event: "progress", phase: "disk_download", remotePath: "Show/file-b.mkv", transferredBytes: 33554432, totalBytes: 2150000000 });
  assert.equal(job.lastTransferBytes, 33554432);
  assert.ok(job.lastTransferAt > 1);
  assert.ok(job.lastTransferFileAt > 1);
});

test("flags a download that crawls for the full window with a large remainder", () => {
  assert.equal(service.downloadCrawlExceeded({ elapsedMs: 60 * 60_000, transferredBytes: 300 * 1024 * 1024, totalBytes: 20 * 1024 * 1024 * 1024 }), true);
  assert.equal(service.downloadCrawlExceeded({ elapsedMs: 60 * 60_000, transferredBytes: 4 * 1024 * 1024 * 1024, totalBytes: 20 * 1024 * 1024 * 1024 }), false);
  assert.equal(service.downloadCrawlExceeded({ elapsedMs: 10 * 60_000, transferredBytes: 5 * 1024 * 1024, totalBytes: 20 * 1024 * 1024 * 1024 }), false);
  assert.equal(service.downloadCrawlExceeded({ elapsedMs: 60 * 60_000, transferredBytes: 20 * 1024 * 1024 * 1024 - 100 * 1024 * 1024, totalBytes: 20 * 1024 * 1024 * 1024 }), false);
  assert.equal(service.downloadCrawlExceeded({}), false);
});

test("keeps the stall baseline within one file so frozen bytes still trip the watchdog", () => {
  const job = { events: [] };
  service.recordEvent(job, { event: "progress", phase: "disk_download", remotePath: "Show/file-a.mkv", transferredBytes: 100, totalBytes: 2100000000 });
  const firstAt = job.lastTransferAt;
  assert.ok(firstAt > 0);
  service.recordEvent(job, { event: "progress", phase: "disk_download", remotePath: "Show/file-a.mkv", transferredBytes: 100, totalBytes: 2100000000 });
  assert.equal(job.lastTransferAt, firstAt);
  assert.equal(job.lastTransferBytes, 100);
});

test("parses a td ls --link stdout line into a stream url", () => {
  assert.equal(service.parseTdLinkOutput("http://127.0.0.1:16169/dl/abc123/raw\n"), "http://127.0.0.1:16169/dl/abc123/raw");
  assert.equal(service.parseTdLinkOutput("warning: slow\nhttps://toodrive.xpbliss.fyi/dl/xyz/raw\n"), "https://toodrive.xpbliss.fyi/dl/xyz/raw");
  assert.equal(service.parseTdLinkOutput("Session expired or invalid. Run: td login\n"), "");
  assert.equal(service.parseTdLinkOutput(""), "");
});

test("resolves missing artifact links with retries and a single relogin", async () => {
  const artifacts = [
    { remotePath: "Show/Season 1/a.mkv" },
    { remotePath: "Show/Season 1/b.mkv", url: "https://example.test/keep" },
    { localPath: "c.mkv" },
  ];
  let calls = 0;
  let relogins = 0;
  await service.resolveArtifactLinks(artifacts, {
    attempts: 4,
    sleepMs: async () => {},
    relogin: async () => { relogins += 1; },
    listLink: async (remotePath) => {
      calls += 1;
      assert.equal(remotePath, "Show/Season 1/a.mkv");
      if (calls === 1) return { url: "", expired: true };
      if (calls === 2) return { url: "", expired: false };
      return { url: "http://127.0.0.1:16169/dl/a/raw", expired: false };
    },
  });
  assert.equal(artifacts[0].url, "http://127.0.0.1:16169/dl/a/raw");
  assert.equal(artifacts[1].url, "https://example.test/keep");
  assert.equal(artifacts[2].url, undefined);
  assert.equal(calls, 3);
  assert.equal(relogins, 1);
});

test("gives up link resolution after the configured attempts", async () => {
  const artifacts = [{ remotePath: "Show/Season 1/a.mkv" }];
  let calls = 0;
  await service.resolveArtifactLinks(artifacts, {
    attempts: 2,
    sleepMs: async () => {},
    listLink: async () => { calls += 1; return { url: "", expired: false }; },
  });
  assert.equal(artifacts[0].url, undefined);
  assert.equal(calls, 2);
});

test("probes a media file duration in whole seconds", async () => {
  const fixture = fileURLToPath(new URL("../Assets/TEMPMSG.mp4", import.meta.url));
  assert.equal(await service.probeMediaDurationSeconds(fixture), 15);
  assert.equal(service.totalDuration({ categories: [{ episodes: [{ durationSeconds: 15 }] }] }), 15);
});

test("normalizes source size and duration aggregates after maintenance", () => {
  const data = {
    categories: [{
      category: "Season 1",
      episodes: [
        { title: "Episode 01", fileSizeBytes: 100, durationSeconds: 10 },
        { title: "Episode 02", fileSizeBytes: 250, durationSeconds: 20 },
      ],
    }],
    totalFileSizeBytes: 999,
    totalDurationSeconds: 999,
  };
  service.normalizeManifestMetadata(data);
  assert.equal(data.totalFileSizeBytes, 350);
  assert.equal(data.totalDurationSeconds, 30);
  delete data.categories[0].episodes[1].durationSeconds;
  service.normalizeManifestMetadata(data);
  assert.equal(data.totalFileSizeBytes, 350);
  assert.equal("totalDurationSeconds" in data, false);
});

test("normalizes legacy local Toodrive links to the public host", () => {
  assert.equal(
    service.normalizeToodriveUrl("http://localhost:16169/dl/example/raw"),
    "https://toodrive.xpbliss.fyi/dl/example/raw",
  );
  assert.equal(
    service.normalizeToodriveUrl("https://toodrive.xpbliss.fyi/dl/example/raw"),
    "https://toodrive.xpbliss.fyi/dl/example/raw",
  );
  assert.equal(
    service.normalizeToodriveUrl("https://td.alexspac.es/dl/example/raw"),
    "https://toodrive.xpbliss.fyi/dl/example/raw",
  );
  assert.equal(
    service.normalizeToodriveUrl("https://uhidontkno--toodrive-serve.modal.run/dl/example/raw"),
    "https://toodrive.xpbliss.fyi/dl/example/raw",
  );
});

test("caps maintenance and torrent settings to safe limits", () => {
  assert.equal(service.maintenanceConcurrency({ concurrency: 1 }), 1);
  assert.equal(service.maintenanceConcurrency({ concurrency: 3 }), 1);
  assert.equal(service.maintenanceConcurrency({ concurrency: 99 }), 1);
  assert.equal(service.torrentConcurrency({ torrentConcurrency: 1 }), 1);
  assert.equal(service.torrentConcurrency({ torrentConcurrency: 3 }), 3);
  assert.equal(service.torrentConcurrency({ torrentConcurrency: 20 }), 20);
  assert.equal(service.torrentConcurrency({ torrentConcurrency: 99 }), 20);
});

test("checks only seasonal categories when every season is selected", async () => {
  const planned = await service.buildMaintenanceWork([{
    title: "Example Show",
    malTitle: "",
    path: "Sources/Files/Anime/Example_Show.json",
    file: "Example_Show.json",
    categories: [
      { category: "Season 1", episodeCount: 12, episodeNumbers: Array.from({ length: 12 }, (_, index) => index + 1) },
      { category: "Special", episodeCount: 1, episodeNumbers: [1] },
      { category: "Shorts", episodeCount: 2, episodeNumbers: [1, 2] },
    ],
  }], { malCheck: false, allCategories: true, addNewSeasons: false });
  assert.deepEqual(planned.work.map((item) => item.category), ["Season 1"]);
});

test("tracks per-file upload failures and clears them on retry success", () => {
  const job = {};
  service.trackJobFileOutcome(job, { event: "error", code: "upload_failed", remotePath: "Show/Season 1/ep07.mkv", message: "failed to upload chunk 5/16" });
  assert.equal(job.failedFiles.length, 1);
  assert.equal(job.failedFiles[0].remotePath, "Show/Season 1/ep07.mkv");
  service.trackJobFileOutcome(job, { event: "error", code: "upload_failed", remotePath: "Show/Season 1/ep07.mkv", message: "failed to upload chunk 5/16" });
  assert.equal(job.failedFiles.length, 1);
  service.trackJobFileOutcome(job, { event: "error", code: "session_expired", remotePath: "Show/Season 1/ep07.mkv" });
  assert.equal(job.failedFiles.length, 1);
  service.trackJobFileOutcome(job, { event: "progress", phase: "disk_upload", remotePath: "Show/Season 1/ep07.mkv" });
  assert.equal(job.failedFiles.length, 1);
  service.trackJobFileOutcome(job, { event: "file_result", outcome: "uploaded", remotePath: "Show/Season 1/ep07.mkv" });
  assert.deepEqual(job.failedFiles, []);
});

test("fails a finished job when uploaded files were skipped", () => {
  assert.equal(service.uploadFailuresError({}), null);
  assert.equal(service.uploadFailuresError({ failedFiles: [] }), null);
  assert.equal(service.uploadFailuresError({ failedFiles: [{ remotePath: "" }] }), null);
  const single = service.uploadFailuresError({ failedFiles: [{ remotePath: "Show/Season 1/ep07.mkv" }] });
  assert.ok(single instanceof Error);
  assert.match(single.message, /1 file failed to upload/);
  assert.match(single.message, /ep07\.mkv/);
  const multiple = service.uploadFailuresError({ failedFiles: [{ remotePath: "a/ep07.mkv" }, { remotePath: "a/ep15.mkv" }] });
  assert.match(multiple.message, /2 files failed to upload/);
});

test("detects season markers in release basenames", () => {
  assert.equal(service.basenameSeasonMarker("DanDaDan/Season 2/[EMBER] Dandadan - 14.mkv"), null);
  assert.equal(service.basenameSeasonMarker("Ghost Stories/Season 1/[Group] Ghost Stories - 02.mkv"), null);
  assert.equal(service.basenameSeasonMarker("[Group] Show S02E03.mkv"), null);
  assert.equal(service.basenameSeasonMarker("[Group] Show Season 2 - 04.mkv"), null);
  assert.equal(service.basenameSeasonMarker("Strike the Blood/Season 1/[Anime Time] Strike the Blood II/[Anime Time] Strike the Blood II - 01.mkv"), 2);
  assert.equal(service.basenameSeasonMarker("Strike the Blood/Season 1/[Anime Time] Strike the Blood III/[Anime Time] Strike the Blood III - 10.mkv"), 3);
  assert.equal(service.basenameSeasonMarker("Rocky II - 4K.mkv"), null);
  assert.equal(service.basenameSeasonMarker("Show II - 1080p.mkv"), null);
  assert.equal(service.basenameSeasonMarker(""), null);
});

test("computes the absolute-to-relative episode offset", () => {
  const arts = (eps) => eps.map((n) => ({ remotePath: `Show/Season 2/Show - ${n}.mkv` }));
  assert.equal(service.absoluteEpisodeOffset(arts([13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), 12);
  assert.equal(service.absoluteEpisodeOffset(arts([1, 2, 3]), [1, 2, 3]), 0);
  assert.equal(service.absoluteEpisodeOffset(arts([1, 2, 14]), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), 0);
  assert.equal(service.absoluteEpisodeOffset([], [1, 2, 3]), 0);
  assert.equal(service.absoluteEpisodeOffset(arts([13, 14]), []), 0);
});

test("keeps absolute-numbered season batches against relative targets", () => {
  const arts = [13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24].map((n) => ({
    remotePath: `DanDaDan/Season 2/[EMBER] Dandadan - ${n}.mkv`,
    url: `https://example.test/${n}`,
  }));
  const maintenance = { categoryName: "Season 2", seasonNumber: 2, targetEpisodes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] };
  assert.equal(service.filterEpisodeArtifacts(arts, maintenance).length, 12);
  assert.deepEqual(service.selectArtifacts(arts, maintenance, []).map((artifact) => artifact.episode), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
});

test("excludes wrong-season files from a multi-season batch", () => {
  const maintenance = {
    categoryName: "Season 1",
    seasonNumber: 1,
    targetEpisodes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  };
  const seasonOne = [2, 3, 4].map((n) => ({
    remotePath: `Strike the Blood/Season 1/[Anime Time] Strike the Blood/[Anime Time] Strike the Blood - 0${n}.mkv`,
    url: `https://example.test/s1e${n}`,
  }));
  const seasonTwo = [1, 2].map((n) => ({
    remotePath: `Strike the Blood/Season 1/[Anime Time] Strike the Blood II/[Anime Time] Strike the Blood II - 0${n}.mkv`,
    url: `https://example.test/s2e${n}`,
  }));
  const explicitTwo = [{
    remotePath: "Strike the Blood/Season 1/[Group] Strike the Blood S02E03.mkv",
    url: "https://example.test/s2e3",
  }];
  const kept = service.filterEpisodeArtifacts([...seasonOne, ...seasonTwo, ...explicitTwo], maintenance);
  assert.deepEqual(kept.map((artifact) => artifact.url), [...seasonOne.map((artifact) => artifact.url), "https://example.test/s2e3"]);
  assert.deepEqual(service.selectArtifacts([...seasonOne, ...seasonTwo], maintenance, []).map((artifact) => artifact.episode), [2, 3, 4]);
});
