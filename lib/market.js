// Live BTC/USD (CoinGecko, Coinbase fallback) and USD/KES (open.er-api.com).
const stub = process.env.NODE_ENV === 'test' ? { btc: Number(process.env.STUB_BTC), kes: Number(process.env.STUB_KES) } : null;
const cache = {};
const json = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { accept: 'application/json', 'user-agent': 'bmm/1.0' } }); if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); };

async function cached(key, ttl, sources) {
  const c = cache[key];
  if (c && Date.now() - c.at < ttl) return c;
  for (const [source, fn] of sources) {
    try { const value = await fn(); if (value && (typeof value !== 'number' || value > 0)) return (cache[key] = { value, source, at: Date.now() }); }
    catch (e) { console.warn('market:', e.message); }
  }
  return c || null;
}
const btc = () => stub ? { value: stub.btc, source: 'TEST STUB', at: Date.now() } : cached('btc', 20000, [
  ['CoinGecko', async () => (await json('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd')).bitcoin.usd],
  ['Coinbase', async () => Number((await json('https://api.coinbase.com/v2/prices/BTC-USD/spot')).data.amount)]]);
const kes = () => stub ? { value: stub.kes, source: 'TEST STUB', at: Date.now() } : cached('kes', 3600000, [
  ['open.er-api.com', async () => (await json('https://open.er-api.com/v6/latest/USD')).rates.KES]]);
const history = () => stub ? { value: [], source: 'TEST STUB', at: Date.now() } : cached('hist', 300000, [
  ['CoinGecko', async () => (await json('https://api.coingecko.com/api/v3/coins/bitcoin/market_chart?vs_currency=usd&days=1')).prices],
  ['Coinbase', async () => (await json('https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=900')).slice(0, 96).reverse().map((c) => [c[0] * 1000, c[4]])]]);

// Money may only move on fresh quotes.
async function quote() {
  const [b, k] = await Promise.all([btc(), kes()]);
  if (!b || !k || Date.now() - b.at > 120000 || Date.now() - k.at > 26 * 3600000) return null;
  return { btcUsd: b.value, usdKes: k.value };
}
module.exports = { btc, kes, history, quote };
