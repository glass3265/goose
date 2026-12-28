import fs from "node:fs/promises";
import { chromium } from "playwright";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const IGNORE_RE = /UPDATE|受付開始|一般発売|販売開始|オンライン販売|在庫限り|グッズ|チケット|ボートレース|競馬|アーカイブ|Member限定|当サイトに関して/i;
const SKIP_TITLE_RE = /^(ライブ|ラジオ|イベント|フェス|ワンマン|メディア|リリース|LIVE|EVENT|MEDIA|RELEASE|NEWS|ALL|\d{1,2}:\d{2})$/i;
const PREF_RE = /(北海道|東京都|大阪府|京都府|.{2,3}県)/;

// 変わらない47都道府県名（短縮形含む）だけは確実に一致させる
const PREFS = [
  "北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県",
  "茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県",
  "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県", "岐阜県",
  "静岡県", "愛知県", "三重県", "滋賀県", "京都府", "大阪府", "兵庫県",
  "奈良県", "和歌山県", "鳥取県", "島根県", "岡山県", "広島県", "山口県",
  "徳島県", "香川県", "愛媛県", "高知県", "福岡県", "佐賀県", "長崎県",
  "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県"
];

const SOURCES = [
  { artist: "Play.Goose", url: "https://playgoose.jp/news", browser: true, crawl: /\/news\/\d+\/?$/ },
  { artist: "Back to the Holiday", url: "https://backtotheholiday.com/schedules/menu/147694", browser: true, noYear: true },
  { artist: "Back to the Holiday", url: "https://backtotheholiday.com/events", browser: true, noYear: true },
  { artist: "関取花", url: "https://www.sekitorihana.com/live" },
  { artist: "神田莉緒香", url: "https://www.kandarioka.com/live/", noYear: true },
  { artist: "竹澤汀", url: "https://migiwa.yokohama/live/", noYear: true },
  { artist: "中村千尋", url: "https://nakamura-chihiro.com/schedule", browser: true, noYear: true },
  { artist: "齊藤ジョニー", url: "https://www.saitojohnny.net/schedule", browser: true },
  { artist: "竹渕慶", url: "https://keitakebuchi.bitfan.id/schedules/menu/65182", browser: true, noYear: true }
];

const prefCache = new Map();

function matchPrefDirect(text) {
  for (const p of PREFS) {
    const short = p === "北海道" ? "北海道" : p.slice(0, -1);
    if (text.includes(p) || text.includes(short)) return p;
  }
  return "";
}

async function resolvePrefByWord(word) {
  const q = word.trim();
  if (!q || q.length < 2 || q.length > 8) return "";
  if (prefCache.has(q)) return prefCache.get(q);

  try {
    const res = await fetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(q)}`, {
      signal: AbortSignal.timeout(6000)
    });
    if (!res.ok) return prefCache.set(q, "").get(q);
    const list = await res.json();
    const title = list?.[0]?.properties?.title || "";
    const pref = title.match(PREF_RE)?.[1] || "";
    prefCache.set(q, pref);
    return pref;
  } catch {
    prefCache.set(q, "");
    return "";
  }
}

async function resolvePref(rawPlace, title, nextLine) {
  // 1. まず47都道府県名（短縮形含む）で直接一致させる
  const direct = matchPrefDirect(`${rawPlace} ${title} ${nextLine}`);
  if (direct) return direct;

  // 2. 括弧内（例: （名古屋））や "at 〇〇" の短い地名だけを切り出して国土地理院APIへ投げる
  const candidates = [];
  const paren = `${rawPlace} ${title}`.match(/[（(]([^）)]{2,8})[）)]/);
  if (paren) candidates.push(paren[1]);
  const atMatch = title.match(/\bat\s+([^\s「」『』]{2,8})/i);
  if (atMatch) candidates.push(atMatch[1]);

  for (const w of candidates) {
    const p = await resolvePrefByWord(w);
    if (p) return p;
  }
  return "";
}

const toLines = (text) => text.split(/\r?\n/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);

const stripHtml = (html) =>
  toLines(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "\n")
      .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6]|dt|dd|a)>/gi, "\n")
      .replace(/<[^>]+>|&nbsp;|&amp;/g, " ")
  );

function parseDate(line, year, month, noYear) {
  let m = line.match(/(202[6-9])[年./-]\s*(\d{1,2})[月./-]\s*(\d{1,2})日?(?:\s*[（(][月火水木金土日祝][）)])?/);
  if (m) return { date: `${m[1]}/${m[2].padStart(2, "0")}/${m[3].padStart(2, "0")}`, rest: line.replace(m[0], "").trim() };
  if (!noYear) return null;
  m = line.match(/^(\d{1,2})[月./]\s*(\d{1,2})日?\s*(?:[（(][月火水木金土日祝][）)])?/);
  if (!m) return null;
  const mo = Number(m[1]), day = Number(m[2]);
  if (mo < 1 || mo > 12 || day < 1 || day > 31) return null;
  const y = month >= 10 && mo <= 6 ? year + 1 : year;
  return { date: `${y}/${String(mo).padStart(2, "0")}/${String(day).padStart(2, "0")}`, rest: line.replace(m[0], "").trim() };
}

const guessType = (text) =>
  /リリース|発売|album|single|配信/i.test(text) ? "RELEASE"
    : /出演|放送|テレビ|ラジオ|メディア|FM|RKK|RKB|RSK/i.test(text) ? "MEDIA"
    : /フェス|イベント|まつり|祭り|トーク|クリスマスマーケット|ワンマン/i.test(text) ? "EVENT"
    : "LIVE";

async function extractEvents(lines, src, monthStart, year, month, fixedTitle = "") {
  const events = [];
  const cleanFixed = fixedTitle.replace(/\s*\|\s*.*$/, "").trim();
  for (let i = 0; i < lines.length; i++) {
    const d = parseDate(lines[i], year, month, Boolean(src.noYear));
    if (!d || d.date < monthStart) continue;

    const next = lines.slice(i + 1, i + 4).filter((l) => !SKIP_TITLE_RE.test(l) && !parseDate(l, year, month, Boolean(src.noYear)));
    const raw = cleanFixed || (d.rest.length >= 4 && !SKIP_TITLE_RE.test(d.rest) ? d.rest : next.join(" "));
    const title = raw.replace(/^[（(][月火水木金土日祝][）)]\s*/, "").trim();
    if (!title || title.length < 4 || SKIP_TITLE_RE.test(title) || IGNORE_RE.test(`${lines[i]} ${title}`)) continue;

    const rawPlace = fixedTitle ? d.rest.replace(/^[@＠]\s*/, "").trim() : "";
    const pref = await resolvePref(rawPlace, title, next[0] || "");
    const place = pref && rawPlace ? `${pref}・${rawPlace}` : (pref || rawPlace || "-");

    events.push({ date: d.date, artist: src.artist, type: guessType(`${lines[i]} ${title}`), place: place.slice(0, 50), title: title.slice(0, 90), url: src.url });
  }
  return events;
}

async function readPage(browser, url, useBrowser) {
  if (!useBrowser) {
    const res = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { "User-Agent": UA, "Accept-Language": "ja,en-US;q=0.9" } });
    if (!res.ok) return { ok: false, code: res.status, lines: [], links: [] };
    return { ok: true, code: res.status, lines: stripHtml(await res.text()), links: [] };
  }
  const page = await browser.newPage({ timezoneId: "Asia/Tokyo", locale: "ja-JP", userAgent: UA });
  try {
    await page.goto(url, { waitUntil: "networkidle", timeout: 25000 });
    await page.waitForTimeout(1200);
    const data = await page.evaluate(() => ({
      text: document.body.innerText || "",
      title: (document.querySelector("h1, h2")?.innerText || document.title || "").trim(),
      links: Array.from(new Set(Array.from(document.querySelectorAll("a[href]")).map((a) => a.href)))
    }));
    return { ok: true, code: 200, lines: toLines(data.text), title: data.title, links: data.links };
  } finally {
    await page.close();
  }
}

const jst = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" }).replaceAll("-", "/");
const year = Number(jst.slice(0, 4)), month = Number(jst.slice(5, 7)), monthStart = `${jst.slice(0, 7)}/01`;

const browser = await chromium.launch({ headless: true });
const reachability = [], collected = [];

try {
  for (const src of SOURCES) {
    try {
      const top = await readPage(browser, src.url, Boolean(src.browser || src.crawl));
      if (!top.ok) { reachability.push({ artist: src.artist, url: src.url, ok: false, code: top.code }); continue; }

      let events = await extractEvents(top.lines, src, monthStart, year, month);
      if (src.crawl) {
        const targets = top.links.filter((u) => src.crawl.test(u)).slice(0, 6);
        for (const u of targets) {
          const sub = await readPage(browser, u, true);
          events = events.concat(await extractEvents(sub.lines, { ...src, url: u, noYear: true }, monthStart, year, month, sub.title));
        }
      }
      reachability.push({ artist: src.artist, url: src.url, ok: true, code: top.code, count: events.length });
      collected.push(...events);
    } catch {
      reachability.push({ artist: src.artist, url: src.url, ok: false, code: 0 });
    }
  }
} finally {
  await browser.close();
}

const deduped = new Map();
for (const e of collected) {
  if (e.date < monthStart) continue;
  const key = `${e.date}|${e.artist}|${e.title.slice(0, 12)}`;
  const prev = deduped.get(key);
  if (!prev || (prev.place === "-" && e.place !== "-")) deduped.set(key, e);
}
const items = Array.from(deduped.values()).sort((a, b) => a.date.localeCompare(b.date));

await fs.writeFile("schedules.json", `${JSON.stringify({ updatedAt: new Date().toISOString(), reachability, items }, null, 2)}\n`, "utf8");
