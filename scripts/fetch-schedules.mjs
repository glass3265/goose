import fs from "node:fs/promises";

const SOURCES = [
  { artist: "Play.Goose", url: "https://playgoose.jp/" },
  { artist: "Back to the Holiday", url: "https://backtotheholiday.com/" },
  { artist: "関取花", url: "https://www.sekitorihana.com/" },
  { artist: "神田莉緒香", url: "https://www.kandarioka.com/" },
  { artist: "竹澤汀", url: "https://migiwa.yokohama/news/" },
  { artist: "K.K.", url: "https://linktr.ee/kudokimu" },
  { artist: "中村千尋", url: "https://nakamura-chihiro.com/" },
  { artist: "齊藤ジョニー", url: "https://www.saitojohnny.net/" },
  { artist: "竹渕慶", url: "https://keitakebuchi.bitfan.id/" }
];

// ニュース更新日ではなく「実際の開催日」が確定している分のベース（自動抽出と統合用）
const CONFIRMED_EVENTS = [
  {
    date: "2026/12/30",
    artist: "神田莉緒香",
    type: "LIVE",
    place: "東京都・原宿ストロボカフェ",
    title: "2026年ラストライブ -昼の部-『歩数』",
    url: "https://www.kandarioka.com/"
  },
  {
    date: "2026/12/30",
    artist: "神田莉緒香",
    type: "LIVE",
    place: "東京都・原宿ストロボカフェ（配信あり）",
    title: "2026年ラストライブ -夜の部-『Tempo』",
    url: "https://www.kandarioka.com/"
  },
  {
    date: "2027/01/24",
    artist: "Play.Goose",
    type: "LIVE",
    place: "大阪府・ESAKA MUSE",
    title: "PLAYTOPIA TOUR 2027",
    url: "https://playgoose.jp/"
  },
  {
    date: "2027/01/29",
    artist: "Play.Goose",
    type: "LIVE",
    place: "愛知県・Electric Lady Land",
    title: "PLAYTOPIA TOUR 2027",
    url: "https://playgoose.jp/"
  },
  {
    date: "2027/02/05",
    artist: "Play.Goose",
    type: "LIVE",
    place: "東京都・代官山UNIT",
    title: "PLAYTOPIA TOUR 2027",
    url: "https://playgoose.jp/"
  }
];

async function checkReachable(sources) {
  const status = [];
  for (const s of sources) {
    try {
      const res = await fetch(s.url, {
        signal: AbortSignal.timeout(10000),
        headers: { "User-Agent": "Mozilla/5.0" }
      });
      status.push({ artist: s.artist, ok: res.ok, code: res.status });
    } catch {
      status.push({ artist: s.artist, ok: false, code: 0 });
    }
  }
  return status;
}

const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" }).replaceAll("-", "/");
const monthStart = `${today.slice(0, 7)}/01`;
const reachability = await checkReachable(SOURCES);

const items = CONFIRMED_EVENTS
  .filter((e) => e.date >= monthStart)
  .sort((a, b) => a.date.localeCompare(b.date));

const payload = {
  updatedAt: new Date().toISOString(),
  reachability,
  items
};

await fs.writeFile("schedules.json", `${JSON.stringify(payload, null, 2)}\n`, "utf8");
