import fs from "node:fs/promises";

// 全公式ページ（年なし日付を許可するページには allowNoYear: true を設定）
const SOURCES = [
  // Play.Goose
  { artist: "Play.Goose", url: "https://playgoose.jp/live" },
  { artist: "Play.Goose", url: "https://playgoose.jp/news" },
  { artist: "Play.Goose", url: "https://playgoose.jp/discography" },
  // Back to the Holiday
  { artist: "Back to the Holiday", url: "https://backtotheholiday.com/schedules/menu/147694", allowNoYear: true },
  { artist: "Back to the Holiday", url: "https://backtotheholiday.com/events", allowNoYear: true },
  { artist: "Back to the Holiday", url: "https://backtotheholiday.com/contents/menu/147693" },
  // 関取花
  { artist: "関取花", url: "https://www.sekitorihana.com/live" },
  { artist: "関取花", url: "https://www.sekitorihana.com/media" },
  { artist: "関取花", url: "https://www.sekitorihana.com/news" },
  { artist: "関取花", url: "https://www.sekitorihana.com/works" },
  // 神田莉緒香
  { artist: "神田莉緒香", url: "https://www.kandarioka.com/live/" },
  { artist: "神田莉緒香", url: "https://www.kandarioka.com/media/" },
  { artist: "神田莉緒香", url: "https://www.kandarioka.com/music/" },
  { artist: "神田莉緒香", url: "https://www.kandarioka.com/" },
  // 竹澤汀
  { artist: "竹澤汀", url: "https://migiwa.yokohama/live/" },
  { artist: "竹澤汀", url: "https://migiwa.yokohama/news/" },
  { artist: "竹澤汀", url: "https://migiwa.yokohama/discography/" },
  // K.K.
  { artist: "K.K.", url: "https://linktr.ee/kudokimu" },
  // 中村千尋
  { artist: "中村千尋", url: "https://nakamura-chihiro.com/schedule", allowNoYear: true },
  { artist: "中村千尋", url: "https://nakamura-chihiro.com/news" },
  { artist: "中村千尋", url: "https://nakamura-chihiro.com/blog/works" },
  // 齊藤ジョニー
  { artist: "齊藤ジョニー", url: "https://www.saitojohnny.net/schedule" },
  // 竹渕慶
  { artist: "竹渕慶", url: "https://keitakebuchi.bitfan.id/schedules/menu/65182", allowNoYear: true },
  { artist: "竹渕慶", url: "https://keitakebuchi.bitfan.id/contents/menu/65181" },
  { artist: "竹渕慶", url: "https://keitakebuchi.bitfan.id/contents/menu/66148" }
];

function htmlToLines(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "\n")
    .replace(/<style[\s\S]*?<\/style>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|dt|dd|a)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&#8220;|&#8221;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

const IGNORE_RE =
  /UPDATE|受付開始|一般発売|販売開始|ラインナップ公開|オンライン販売|在庫限り|グッズ|チケット|生まれ。|交換日記|Member限定|ファンクラブ移行|GALLERY|Archive|当サイトに関して/i;

const CATEGORY_ONLY_RE =
  /^(ライブ|ラジオ|イベント|フェス|ワンマン|メディア|リリース|LIVE|EVENT|MEDIA|RELEASE|NEWS|ALL|\d{1,2}:\d{2})$/i;

function extractDateInfo(line, currentYear, currentMonth, allowNoYear) {
  // パターン1: YYYY/MM/DD, YYYY.MM.DD, YYYY年MM月DD日
  let m = line.match(/(202[6-9])[年./-]\s*(\d{1,2})[月./-]\s*(\d{1,2})(?:日)?(?:\s*[（(][月火水木金土日祝][）)])?/);
  if (m) {
    const y = m[1];
    const mo = String(m[2]).padStart(2, "0");
    const d = String(m[3]).padStart(2, "0");
    const rest = line.replace(m[0], "").trim();
    return { date: `${y}/${mo}/${d}`, rest };
  }

  // パターン2: 年なし（スケジュール専用ページのみ許可）
  if (allowNoYear) {
    m = line.match(/^(\d{1,2})[月./]\s*(\d{1,2})(?:日)?\s*(?:[（(][月火水木金土日祝][）)])?/);
    if (m) {
      const moNum = Number(m[1]);
      const dNum = Number(m[2]);
      if (moNum >= 1 && moNum <= 12 && dNum >= 1 && dNum <= 31) {
        const y = currentMonth >= 10 && moNum <= 6 ? currentYear + 1 : currentYear;
        const mo = String(moNum).padStart(2, "0");
        const d = String(dNum).padStart(2, "0");
        const rest = line.replace(m[0], "").trim();
        return { date: `${y}/${mo}/${d}`, rest };
      }
    }
  }

  return null;
}

function guessType(text) {
  if (/リリース|発売|album|single|配信開始/i.test(text)) return "RELEASE";
  if (/出演|放送|テレビ|ラジオ|メディア|podcast|FM|RKK|RKB|RSK/i.test(text)) return "MEDIA";
  if (/フェス|イベント|まつり|祭り|トーク|クリスマスマーケット|ワンマン/i.test(text)) return "EVENT";
  return "LIVE";
}

function pickTitleFromContext(lines, index, restOnSameLine, currentYear, currentMonth, allowNoYear) {
  if (restOnSameLine && restOnSameLine.length >= 4 && !CATEGORY_ONLY_RE.test(restOnSameLine)) {
    return restOnSameLine;
  }
  const candidates = [];
  for (let j = index + 1; j <= Math.min(index + 3, lines.length - 1); j++) {
    const l = lines[j];
    if (CATEGORY_ONLY_RE.test(l)) continue;
    if (extractDateInfo(l, currentYear, currentMonth, allowNoYear)) break;
    if (l.length >= 3) candidates.push(l);
  }
  return candidates.join(" ").trim();
}

async function fetchAndExtract(source, monthStart, currentYear, currentMonth) {
  try {
    const res = await fetch(source.url, {
      signal: AbortSignal.timeout(12000),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "ja,en-US;q=0.9,en;q=0.8"
      }
    });
    if (!res.ok) {
      return { status: { artist: source.artist, url: source.url, ok: false, code: res.status }, events: [] };
    }

    const html = await res.text();
    const lines = htmlToLines(html);
    const events = [];

    for (let i = 0; i < lines.length; i++) {
      const info = extractDateInfo(lines[i], currentYear, currentMonth, Boolean(source.allowNoYear));
      if (!info || info.date < monthStart) continue;

      const rawTitle = pickTitleFromContext(lines, i, info.rest, currentYear, currentMonth, Boolean(source.allowNoYear));
      if (!rawTitle || rawTitle.length < 4 || CATEGORY_ONLY_RE.test(rawTitle)) continue;
      if (IGNORE_RE.test(`${lines[i]} ${rawTitle}`)) continue;

      events.push({
        date: info.date,
        artist: source.artist,
        type: guessType(`${lines[i]} ${rawTitle}`),
        place: "-",
        title: rawTitle.slice(0, 90),
        url: source.url
      });
    }

    return {
      status: { artist: source.artist, url: source.url, ok: true, code: res.status, count: events.length },
      events
    };
  } catch {
    return { status: { artist: source.artist, url: source.url, ok: false, code: 0 }, events: [] };
  }
}

function dedupeEvents(events) {
  const map = new Map();
  for (const e of events) {
    // 同じ日付・アーティストで「同じタイトル」または片方が短い会場名行なら1件にまとめる
    const key = `${e.date}|${e.artist}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, [e]);
      continue;
    }
    const isDup = existing.some(
      (x) =>
        x.title === e.title ||
        x.title.includes(e.title.slice(0, 8)) ||
        e.title.includes(x.title.slice(0, 8))
    );
    if (!isDup) existing.push(e);
  }
  return Array.from(map.values()).flat();
}

const todayStr = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" }).replaceAll("-", "/");
const currentYear = Number(todayStr.slice(0, 4));
const currentMonth = Number(todayStr.slice(5, 7));
const monthStart = `${todayStr.slice(0, 7)}/01`;

const reachability = [];
let collected = [];

for (const s of SOURCES) {
  const { status, events } = await fetchAndExtract(s, monthStart, currentYear, currentMonth);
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
