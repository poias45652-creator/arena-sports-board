// Only the dedicated, already-paired member feed can write these records.
// No browser input, live lines, account fields or inferred prices.
const kinds = ['spread', 'total', 'moneyline'];
const leagues = ['NBL','KBL'];
const dayMs = 86400000;
const dayTW = ms => new Date(ms+28800000).toISOString().slice(0,10);
const club = code => typeof code==='string' && /^[A-Z]{2,3}$/.test(code);

function publicPrice(q) {
  if (!kinds.includes(q?.kind) || ![q.home,q.away].every(n=>Number.isFinite(n)&&n>0) ||
      !Number.isFinite(q.line) || !Number.isFinite(q.boundary) ||
      !Array.isArray(q.labels) || q.labels.length!==2 || !q.labels.every(x=>typeof x==='string'&&x.length<=90) ||
      (q.parts!=null && (!Array.isArray(q.parts)||!q.parts.every(Number.isFinite)))) return null;
  const {kind,line,boundary,parts,home,away,labels}=q;
  return {kind,line,boundary,parts,home,away,labels};
}

export function incomingPrices(markets, now=Date.now()) {
  const rows = new Map();
  for (const m of markets || []) {
    const observed=Date.parse(m.checkedAt), tip=Date.parse(m.startsAt);
    if (m.source!=='tz' || m.current!==true || !leagues.includes(m.league) ||
        !club(m.home) || !club(m.away) || m.home===m.away ||
        !(observed<=now && now-observed<120000 && tip>now) || !Array.isArray(m.quotes)) continue;
    for (const q of m.quotes) {
      const quote=publicPrice(q);
      if (!quote) continue;
      const key=[m.league,m.home,m.away,tip,q.kind].join('/');
      // Conflicting duplicates are never resolved by array order.
      if (rows.has(key)) {rows.set(key,null);continue;}
      rows.set(key,{league:m.league,home:m.home,away:m.away,tip:m.startsAt,
        observed:m.checkedAt,kind:quote.kind,quote});
    }
  }
  return [...rows.values()].filter(Boolean);
}

let lastSaved='';
export async function saveRegionalPrices(db, markets) {
  const rows=incomingPrices(markets);
  if (!rows.length) return 0;
  const payload=JSON.stringify(rows);
  if (lastSaved===payload) return 0;
  // Use DB time too. A delayed task cannot create or revise a post-tip record.
  const result=await db.prepare(`INSERT INTO regional_pregame_prices (league,home,away,tip,kind,observed,quote)
    SELECT league,home,away,tip,kind,observed,quote FROM jsonb_to_recordset(?::jsonb)
    AS r(league text,home text,away text,tip timestamptz,kind text,observed timestamptz,quote jsonb)
    WHERE observed<=clock_timestamp() AND observed>clock_timestamp()-interval '120 seconds' AND clock_timestamp()<tip
    ON CONFLICT (league,tip,home,away,kind) DO UPDATE
      SET observed=excluded.observed,quote=excluded.quote
      WHERE regional_pregame_prices.observed<excluded.observed AND clock_timestamp()<excluded.tip`)
    .bind(payload).run();
  lastSaved=payload;
  return result.meta.changes;
}

export async function archivedPrices(db, league, day, now=Date.now()) {
  if (!leagues.includes(league) || ![dayTW(now),dayTW(now-dayMs)].includes(day)) return [];
  const start=day+'T00:00:00+08:00';
  const {results}=await db.prepare(`SELECT home,away,tip,observed,quote::text AS price
    FROM regional_pregame_prices WHERE league=? AND tip>=?::timestamptz
      AND tip<?::timestamptz+interval '24 hours' AND tip<=clock_timestamp() AND observed<tip
    ORDER BY tip,home,away`).bind(league,start,start).all();
  const events=new Map();
  for (const row of results) {
    const tip=new Date(row.tip).getTime(),seen=new Date(row.observed).getTime();
    if (!(seen<tip && tip<=now) || dayTW(tip)!==day || !club(row.home) || !club(row.away) || row.home===row.away) continue;
    let quote;
    try {quote=publicPrice(JSON.parse(row.price));} catch {continue;}
    if (!quote) continue;
    const key=[row.home,row.away,tip].join('/');
    const checkedAt=new Date(seen).toISOString();
    const m=events.get(key) || {source:'tz',league,home:row.home,away:row.away,startsAt:new Date(tip).toISOString(),
      current:false,checkedAt,quotes:[]};
    if (checkedAt>m.checkedAt) m.checkedAt=checkedAt;
    m.quotes.push({...quote,checkedAt});
    events.set(key,m);
  }
  for (const m of events.values()) m.quotes.sort((a,b)=>kinds.indexOf(a.kind)-kinds.indexOf(b.kind));
  return [...events.values()];
}
