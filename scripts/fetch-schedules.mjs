import fs from "node:fs/promises";
import { chromium } from "playwright";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const IGNORE_RE = /UPDATE|受付開始|一般発売|販売開始|オンライン販売|在庫限り|グッズ|チケット|ボートレース|競馬|アーカイブ|Member限定|当サイトに関して/i;
const SKIP_TITLE_RE = /^(ライブ|ラジオ|イベント|フェス|ワンマン|メディア|リリース|LIVE|EVENT|MEDIA|RELEASE|NEWS|ALL|\d{1,2}:\d{2})$/i;

const SOURCES = [
  { artist: "Play.Goose", url: "https://playgoose.jp/news", browser: true, crawl: /\/news\/\d+\/?$/ },
  { artist: "Back to the Holiday", url: "https://backtotheholiday.com/schedules/menu/147694", browser: true, noYear: true },
  { artist: "Back to the Holiday", url: "https://backtotheholiday.com/events", browser: true, noYear: true },
  { artist: "関取花", url: "https://www.sekitorihana.com/live", browser: true },
  { artist: "神田莉緒香", url: "https://www.kandarioka.com/live/", browser: true, noYear: true },
  { artist: "竹澤汀", url: "https://migiwa.yokohama/live/", noYear: true },
  { artist: "中村千尋", url: "https://nakamura-chihiro.com/schedule", browser: true, noYear: true },
  { artist: "齊藤ジョニー", url: "https://www.saitojohnny.net/schedule", browser: true },
  { artist: "竹渕慶", url: "https://keitakebuchi.bitfan.id/schedules/menu/65182", browser: true, noYear: true }
];

function joinSplitDates(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i], b = lines[i + 1], c = lines[i + 2], d = lines[i + 3];
    if (/^202[6-9]$/.test(a) && /^\d{1,2}$/.test(b) && c === "/" && /^\d{1,2}$/.test(d)) {
      out.push(`${a}/${b.padStart(2, "0")}/${d.padStart(2, "0")}`);
      i += 3;
    } else if (/^202[6-9]$/.test(a) && /^(\d{1,2})[\s/]+(\d{1,2})$/.test(b)) {
      const [, m, day] = b.match(/^(\d{1,2})[\s/]+(\d{1,2})$/);
      out.push(`${a}/${m.padStart(2, "0")}/${day.padStart(2, "0")}`);
      i += 1;
    } else if (/^202[6-9]$/.test(a) && /^\d{1,2}$/.test(b) && /^\d{1,2}$/.test(c)) {
      out.push(`${a}/${b.padStart(2, "0")}/${c.padStart(2, "0")}`);
      i += 2;
    } else {
      out.push(a);
    }
  }
  return out;
}

const toLines = (text) => joinSplitDates(text.split(/\r?\n/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean));

const stripHtml = (html) =>
  toLines(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "\n")
      .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6]|dt|dd|a)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&#8220;|&#8221;/g, '"')
      .replace(/&#8217;|&#39;/g, "'")
      .replace(/&nbsp;|&amp;/g, " ")
  );

function parseDate(line, year, month, noYear) {
  let m = line.match(/(202[6-9])[年./-]\s*(\d{1,2})[月./-]\s*(\d{1,2})日?(?:\s*[（(][月火水木金土日祝][）)])?/);
  if (m) return { date: `${m[1]}/${m[2].padStart(2, "0")}/${m[3].padStart(2, "0")}`, rest: line.replace(m[0], "").trim() };
  m = line.match(/^(2[6-9])[年./-]\s*(\d{1,2})[月./-]\s*(\d{1,2})日?(?:\s*[（(][月火水木金土日祝][）)])?/);
  if (m) return { date: `20${m[1]}/${m[2].padStart(2, "0")}/${m[3].padStart(2, "0")}`, rest: line.replace(m[0], "").trim() };
  if (!noYear) return null;
  m = line.match(/^(\d{1,2})[月./]\s*(\d{1,2})日?\s*(?:[（(][月火水木金土日祝][）)])?/);
  if (!m) return null;
  const mo = Number(m[1]), day = Number(m[2]);
  if (mo < 1 || mo > 12 || day < 1 || day > 31) return null;
  const y = month >= 10 && mo <= 6 ? year + 1 : year;
  return { date: `${y}/${String(mo).padStart(2, "0")}/${String(day).padStart(2, "0")}`, rest: line.replace(m[0], "").trim() };
}

function normalizeForMatch(s) {
  return String(s || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\-–—‐‑~〜・/／.,。、()（）[\]【】［］「」『』"'’`´:：;；!?！？@＠#＃&＆*＊+＋=＝|｜]/g, "");
}

function decodeSafe(href) {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

function bigramDice(a, b) {
  if (a.length < 2 || b.length < 2) return 0;
  const setA = new Set();
  for (let i = 0; i < a.length - 1; i++) setA.add(a.slice(i, i + 2));
  let hit = 0;
  const seenB = new Set();
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    if (seenB.has(bg)) continue;
    seenB.add(bg);
    if (setA.has(bg)) hit++;
  }
  return (2 * hit) / (setA.size + seenB.size);
}

function sameOrigin(a, b) {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

// 1. 同一カード/コンテナ内の日付一致 → 2. 正規化文字列一致 → 3. バイグラム類似度（固有名詞ハードコードなし）
function findEventUrl(date, title, linkRecords, fallbackUrl) {
  const candidates = (linkRecords || []).filter((item) => item.href && item.href !== fallbackUrl && sameOrigin(item.href, fallbackUrl));
  if (candidates.length === 0) return fallbackUrl;

  const targetNorm = normalizeForMatch(title);
  const dateCompact = date.replaceAll("/", "");
  const dateMdCompact = date.slice(5).replace("/", "");
  const dateMdZeroTrim = `${Number(date.slice(5, 7))}${Number(date.slice(8, 10))}`;

  // 1) 同じカード/親要素内に日付が含まれるリンクを優先
  const dateMatched = candidates.filter((item) => {
    const ctx = normalizeForMatch(`${item.contextText} ${decodeSafe(item.href)}`);
    return ctx.includes(dateCompact) || ctx.includes(dateMdCompact) || ctx.includes(dateMdZeroTrim);
  });

  const pool = dateMatched.length > 0 ? dateMatched : candidates;

  if (targetNorm.length >= 3) {
    for (const item of pool) {
      const tNorm = normalizeForMatch(item.text);
      const cNorm = normalizeForMatch(item.contextText);
      const uNorm = normalizeForMatch(decodeSafe(item.href));
      if ((tNorm && (tNorm.includes(targetNorm) || targetNorm.includes(tNorm))) || (uNorm && uNorm.includes(targetNorm))) {
        return item.href;
      }
      if (cNorm && cNorm.includes(targetNorm)) return item.href;
    }

    let bestHref = fallbackUrl;
    let bestScore = 0;
    for (const item of pool) {
      const hay = normalizeForMatch(`${item.text} ${item.contextText} ${decodeSafe(item.href)}`);
      const score = Math.max(bigramDice(targetNorm, normalizeForMatch(item.text)), bigramDice(targetNorm, hay) * 0.9);
      if (score > bestScore) {
        bestScore = score;
        bestHref = item.href;
      }
    }
    if (bestScore >= 0.35) return bestHref;
  }

  if (dateMatched.length === 1) return dateMatched[0].href;
  return fallbackUrl;
}

function cleanVenue(raw) {
  return raw
    .replace(/[（(][^）)]*(?:都|道|府|県|市|区|町|村|ビル|階|駅|徒歩)[^）)]*[）)]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractPlaceFromLines(lines) {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(/^(?:[【\[［]\s*(?:会場|場所|VENUE|PLACE)\s*[】\]］]|(?:会\s*場|場\s*所|VENUE|PLACE)\s*[:：])\s*(.*)$/i);
    if (m) {
      const value = cleanVenue(m[1] || lines[i + 1] || "");
      if (value && value.length >= 2 && !/^(日程|日時|時間|開場|開演|OPEN|START|チケット|料金|問)/i.test(value)) {
        return value.slice(0, 50);
      }
    }
    const bulletVenue = line.match(/^[・●]\s*([^（(]+会場[^）)]*)[（(]([^）)]+)[）)]/);
    if (bulletVenue) {
      const value = cleanVenue(`${bulletVenue[1]}（${bulletVenue[2]}）`);
      if (value) return value.slice(0, 50);
    }
  }
  return "-";
}

function extractEvents(lines, src, monthStart, year, month, fixedTitle = "", linkRecords = []) {
  const events = [];
  const cleanFixed = fixedTitle.replace(/\s*\|\s*.*$/, "").trim();
  for (let i = 0; i < lines.length; i++) {
    const d = parseDate(lines[i], year, month, Boolean(src.noYear));
    if (!d || d.date < monthStart) continue;

    const nextValid = lines
      .slice(i + 1, i + 4)
      .filter((l) => !SKIP_TITLE_RE.test(l) && !parseDate(l, year, month, Boolean(src.noYear)) && !IGNORE_RE.test(l))
      .map((l) => l.replace(/^[（(][月火水木金土日祝][）)]\s*/, "").trim())
      .find((l) => l.length >= 4);

    const raw = cleanFixed || (d.rest.length >= 4 && !SKIP_TITLE_RE.test(d.rest) ? d.rest : (nextValid || ""));
    const title = raw.replace(/^[（(][月火水木金土日祝][）)]\s*/, "").trim();
    if (!title || title.length < 4 || SKIP_TITLE_RE.test(title) || IGNORE_RE.test(`${lines[i]} ${title}`)) continue;

    const place = fixedTitle ? cleanVenue(d.rest.replace(/^[@＠]\s*/, "")).slice(0, 50) || "-" : "-";
    const url = fixedTitle ? src.url : findEventUrl(d.date, title, linkRecords, src.url);
    events.push({ date: d.date, artist: src.artist, place, title: title.slice(0, 90), url });
  }
  return events;
}

async function readPage(browser, url, useBrowser) {
  if (!useBrowser) {
    const res = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { "User-Agent": UA, "Accept-Language": "ja,en-US;q=0.9" } });
    if (!res.ok) return { ok: false, code: res.status, lines: [], links: [], linkRecords: [] };
    return { ok: true, code: res.status, lines: stripHtml(await res.text()), links: [], linkRecords: [] };
  }
  const page = await browser.newPage({ timezoneId: "Asia/Tokyo", locale: "ja-JP", userAgent: UA });
  try {
    await page.goto(url, { waitUntil: "networkidle", timeout: 25000 });
    await page.waitForTimeout(1200);
    const data = await page.evaluate(() => {
      const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
      const anchors = Array.from(document.querySelectorAll("a[href]"));
      const links = Array.from(new Set(anchors.map((a) => a.href)));
      const linkRecords = anchors.map((a) => {
        const container = a.closest("article, li, tr, section, [class*='item'], [class*='card'], [class*='live'], [class*='schedule'], [class*='event']") || a.parentElement;
        return {
          href: a.href,
          text: clean(a.innerText),
          contextText: clean(container ? container.innerText : "").slice(0, 300)
        };
      });
      return {
        text: document.body.innerText || "",
        title: clean(document.querySelector("h1, h2")?.innerText || document.title || ""),
        links,
        linkRecords
      };
    });
    return { ok: true, code: 200, lines: toLines(data.text), title: data.title, links: data.links, linkRecords: data.linkRecords };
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

      let events = extractEvents(top.lines, src, monthStart, year, month, "", top.linkRecords);
      if (src.crawl) {
        const targets = top.links.filter((u) => src.crawl.test(u)).slice(0, 6);
        for (const u of targets) {
          const sub = await readPage(browser, u, true);
          events = events.concat(extractEvents(sub.lines, { ...src, url: u, noYear: true }, monthStart, year, month, sub.title));
        }
      } else {
        const detailCache = new Map();
        for (const ev of events) {
          if (ev.place !== "-" || !ev.url || ev.url === src.url) continue;
          if (!detailCache.has(ev.url)) {
            try {
              const detail = await readPage(browser, ev.url, true);
              detailCache.set(ev.url, detail.ok ? extractPlaceFromLines(detail.lines) : "-");
            } catch {
              detailCache.set(ev.url, "-");
            }
          }
          ev.place = detailCache.get(ev.url);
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
