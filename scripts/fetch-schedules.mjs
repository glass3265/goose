import fs from "node:fs/promises";

const SOURCES = [
  { artist: "Play.Goose", url: "https://playgoose.jp/" },
  { artist: "Back to the Holiday", url: "https://backtotheholiday.com/" },
  { artist: "関取花", url: "https://www.sekitorihana.com/" },
  { artist: "竹澤汀", url: "https://migiwa.yokohama/" },
  { artist: "竹渕慶", url: "https://keitakebuchi.bitfan.id/" },
  { artist: "神田莉緒香", url: "https://www.kandarioka.com/" },
  { artist: "中村千尋", url: "https://nakamura-chihiro.com/" },
  { artist: "齊藤ジョニー", url: "https://www.saitojohnny.net/" },
  { artist: "K.K.", url: "https://linktr.ee/kudokimu" }
];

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

function htmlToLines(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "\n")
    .replace(/<style[\s\S]*?<\/style>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|dt|dd)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&#8220;|&#8221;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

// 発表日・販売開始・グッズ公開などの告知ノイズを除外
const IGNORE_RE =
  /UPDATE|発表|受付開始|一般発売|開催決定|販売開始|ラインナップ公開|グッズ|チケット|生まれ。|交換日記|Member限定|ファンクラブ移行|GALLERY|Archive|当サイトに関して/i;

function normalizeDate(str) {
  const m = str.match(/(202[6-9])[年./-]\s*(\d{1,2})[月./-]\s*(\d{1,2})/);
  if (!m) return null;
  const y = m[1];
  const mo = String(m[2]).padStart(2, "0");
  const d = String(m[3]).padStart(2, "0");
  return `${y}/${mo}/${d}`;
}

function guessType(text) {
  if (/リリース|発売|album|single|配信開始/i.test(text)) return "RELEASE";
  if (/出演|放送|テレビ|ラジオ|メディア|podcast/i.test(text)) return "MEDIA";
  if (/フェス|イベント|警察署長|まつり|祭り|トーク/i.test(text)) return "EVENT";
  return "LIVE";
}

async function fetchAndExtract(source, monthStart) {
  try {
    const res = await fetch(source.url, {
      signal: AbortSignal.timeout(10000),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "ja,en-US;q=0.9,en;q=0.8"
      }
    });
    if (!res.ok) return { status: { artist: source.artist, ok: false, code: res.status }, events: [] };

    const html = await res.text();
    const lines = htmlToLines(html);
    const events = [];

    for (let i = 0; i < lines.length; i++) {
      const date = normalizeDate(lines[i]);
      if (!date || date < monthStart) continue;

      const next = lines[i + 1] && !normalizeDate(lines[i + 1]) ? lines[i + 1] : "";
      const rawTitle = (next || lines[i]).replace(/\s+/g, " ").trim();
      if (!rawTitle || rawTitle.length < 4 || IGNORE_RE.test(`${lines[i]} ${rawTitle}`)) continue;

      events.push({
        date,
        artist: source.artist,
        type: guessType(rawTitle),
        place: "-",
        title: rawTitle.slice(0, 80),
        url: source.url
      });
    }

    return { status: { artist: source.artist, ok: true, code: res.status }, events };
  } catch {
    return { status: { artist: source.artist, ok: false, code: 0 }, events: [] };
  }
}

function dedupeEvents(events) {
  const map = new Map();
  for (const e of events) {
    const key = `${e.date}|${e.artist}|${e.title.replace(/\s+/g, "").toLowerCase()}`;
    if (!map.has(key)) map.set(key, e);
  }
  return Array.from(map.values());
}

const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" }).replaceAll("-", "/");
const monthStart = `${today.slice(0, 7)}/01`;

const reachability = [];
let collected = [...CONFIRMED_EVENTS];

for (const s of SOURCES) {
  const { status, events } = await fetchAndExtract(s, monthStart);
  reachability.push(status);
  collected = collected.concat(events);
}

const items = dedupeEvents(collected.filter((e) => e.date >= monthStart)).sort((a, b) =>
  a.date.localeCompare(b.date)
);

const payload = {
  updatedAt: new Date().toISOString(),
  reachability,
  items
};

await fs.writeFile("schedules.json", `${JSON.stringify(payload, null, 2)}\n`, "utf8");
