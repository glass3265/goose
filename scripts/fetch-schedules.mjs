function findEventUrl(date, title, linkRecords, fallbackUrl) {
  const candidates = (linkRecords || []).filter(
    (item) => item.href && item.href !== fallbackUrl && sameOrigin(item.href, fallbackUrl)
  );
  if (candidates.length === 0) return fallbackUrl;

  const targetNorm = normalizeForMatch(title);
  const dateCompact = date.replaceAll("/", "");
  const dateMdCompact = date.slice(5).replace("/", "");
  const dateMdZeroTrim = `${Number(date.slice(5, 7))}${Number(date.slice(8, 10))}`;

  const dateMatched = candidates.filter((item) => {
    const ctx = normalizeForMatch(`${item.contextText} ${decodeSafe(item.href)}`);
    return ctx.includes(dateCompact) || ctx.includes(dateMdCompact) || ctx.includes(dateMdZeroTrim);
  });

  // 同一日付のリンクが1つに絞れるならそのまま採用
  if (dateMatched.length === 1) return dateMatched[0].href;

  const pool = dateMatched.length > 0 ? dateMatched : candidates;
  if (targetNorm.length < 3) return fallbackUrl;

  for (const item of pool) {
    const tNorm = normalizeForMatch(item.text);
    const uNorm = normalizeForMatch(decodeSafe(item.href));
    if ((tNorm && (tNorm.includes(targetNorm) || targetNorm.includes(tNorm))) || (uNorm && uNorm.includes(targetNorm))) {
      return item.href;
    }
  }

  let bestHref = fallbackUrl;
  let bestScore = 0;
  for (const item of pool) {
    const hay = normalizeForMatch(`${item.text} ${item.contextText} ${decodeSafe(item.href)}`);
    const score = Math.max(
      bigramDice(targetNorm, normalizeForMatch(item.text)),
      bigramDice(targetNorm, hay) * 0.9
    );
    if (score > bestScore) {
      bestScore = score;
      bestHref = item.href;
    }
  }
  return bestScore >= 0.2 ? bestHref : fallbackUrl;
}
