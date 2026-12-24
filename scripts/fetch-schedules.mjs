import fs from "node:fs/promises";
import { chromium } from "playwright";

const SOURCES = [
  // Play.Goose
  { artist: "Play.Goose", url: "https://playgoose.jp/live", useBrowser: true },
  { artist: "Play.Goose", url: "https://playgoose.jp/news", useBrowser: true },
  // Back to the Holiday
  { artist: "Back to the Holiday", url: "https://backtotheholiday.com/schedules/menu/147694", allowNoYear: true, useBrowser: true },
  { artist: "Back to the Holiday", url: "https://backtotheholiday.com/events", allowNoYear: true, useBrowser: true },
  // 関取花
  { artist: "関取花", url: "https://www.sekitorihana.com/live" },
  // 神田莉緒香
  { artist: "神田莉緒香", url: "https://www.kandarioka.com/live/", allowNoYear: true },
  // 竹澤汀
  { artist: "竹澤汀", url: "https://migiwa.yokohama/live/", allowNoYear: true },
  // 中村千尋
  { artist: "中村千尋", url: "https://nakamura-chihiro.com/schedule", allowNoYear: true, useBrowser: true },
  // 齊藤ジョニー
  { artist: "齊藤ジョニー", url: "https://www.saitojohnny.net/schedule", useBrowser: true },
  // 竹渕慶
  { artist: "竹渕慶", url: "https://keitakebuchi.bitfan.id/schedules/menu/65182", allowNoYear: true, useBrowser: true }
];

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const IGNORE_RE =
  /UPDATE|受付開始|一般発売|販売開始|ラインナップ公開|オンライン販売|在庫限り|グッズ|チケット|ボートレース|競馬|アーカイブ|過去|生まれ。|交換日記|Member限定|ファンクラブ移行|GALLERY|Archive|当サイトに関して/i;

const CATEGORY_ONLY_RE =
  /^(ライブ|ラジオ|イベント|フェス|ワンマン|メディア|リリース|LIVE|EVENT|MEDIA|RELEASE|NEWS|ALL|\d{1,2}:\d{2})$/i;

function textToLines(text) {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function htmlToLines(html) {
  return textToLines(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, "\n")
      .replace(/<style[\s\S]*?<\/style>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h[1-6]|dt|dd|a)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&#8220;|&#8221;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&")
  );
}

function extractDateInfo(line, currentYear, currentMonth, allowNoYear) {
  let m = line.match(/(202[6-9])[年./-]\s*(\d{1,2})[月./-]\s*(\d{1,2})(?:日)?(?:\s*[（(][月火水木金土日祝][）)])?/);
  if (m) {
    const y = m[1];
    const mo = String(m[2]).padStart(2, "0");
    const d = String(m[3]).padStart(2, "0");
    const rest = line.replace(m[0], "").trim();
    return { date: `${y}/${mo}/${d}`, rest };
  }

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

function parseLinesToEvents(lines, source, monthStart, currentYear, currentMonth) {
  const events = [];
  for (let i = 0; i < lines.length; i++) {
    const info = extractDateInfo(lines[i], currentYear, currentMonth, Boolean(source.allowNoYear));
    if (!info || info.date < monthStart) continue;

    const rawTitle = pickTitleFromContext(lines, i, info.rest, currentYear, currentMonth, Boolean(source.allowNoYear));
    const cleanTitle = rawTitle.replace(/^[（(][月火水木金土日祝][）)]\s*/, "").trim();
    if (!cleanTitle || cleanTitle.length < 4 || CATEGORY_ONLY_RE.test(cleanTitle)) continue;
    if (IGNORE_RE.test(`${lines[i]} ${cleanTitle}`)) continue;

    events.push({
      date: info.date,
      artist: source.artist,
      type: guessType(`${lines[i]} ${cleanTitle}`),
      place: "-",
      title: cleanTitle.slice(0, 90),
      url: source.url
    });
  }
  return events;
}

async function fetchWithBrowser(browser, url) {
  const page = await browser.newPage({
    timezoneId: "Asia/Tokyo",
    locale: "ja-JP",
    userAgent: UA
  });
  try {
    await page.goto(url, { waitUntil: "networkidle", timeout: 25000 });
    await page.waitForTimeout(1500);
    return await page.evaluate(() => document.body.innerText || "");
  } finally {
    await page.close();
  }
}

async function fetchSource(source, browser, monthStart, currentYear, currentMonth) {
  try {
    let lines = [];
    let code = 200;

    if (source.useBrowser && browser) {
      const bodyText = await fetchWithBrowser(browser, source.url);
      lines = textToLines(bodyText);
    } else {
      const res = await fetch(source.url, {
        signal: AbortSignal.timeout(12000),
        headers: {
          "User-Agent": UA,
          "Accept-Language": "ja,en-US;q=0.9,en;q=0.8"
        }
      });
      code = res.status;
      if (!res.ok) {
        return { status: { artist: source.artist, url: source.url, ok: false, code }, events: [] };
      }
      lines = htmlToLines(await res.text());
    }

    const events = parseLinesToEvents(lines, source, monthStart, currentYear, currentMonth);
    return {
      status: {
        artist: source.artist,
        url: source.url,
        ok: true,
        code,
        mode: source.useBrowser ? "playwright" : "fetch",
        count: events.length
      },
      events
    };
  } catch {
    return { status: { artist: source.artist, url: source.url, ok: false, code: 0 }, events: [] };
  }
}

function dedupeEvents(events) {
  const map = new Map();
  for (const e of events) {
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

const browser = await chromium.launch({ headless: true });
const reachability = [];
let collected = [];

try {
  for (const s of SOURCES) {
    const { status, events } = await fetchSource(s, browser, monthStart, currentYear, currentMonth);
    reachability.push(status);
    collected = collected.concat(events);
  }
} finally {
  await browser.close();
}

const items = dedupeEvents(collected.filter((e) => e.date >= monthStart)).sort((a, b) =>
  a.date.localeCompare(b.date)
);

await fs.writeFile(
  "schedules.json",
  `${JSON.stringify({ updatedAt: new Date().toISOString(), reachability, items }, null, 2)}\n`,
  "utf8"
);
