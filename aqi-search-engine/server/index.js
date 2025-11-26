require('dotenv').config();
const express = require('express');
const axios = require('axios');
const LRU = require('lru-cache');
const cors = require('cors');

const PORT = process.env.PORT || 5000;
const AQICN_TOKEN = process.env.AQICN_TOKEN || '';
const CACHE_MAX = parseInt(process.env.CACHE_MAX_ENTRIES || '200', 10);
const CACHE_TTL_SECONDS = parseInt(process.env.CACHE_TTL_SECONDS || '300', 10);

const app = express();
app.use(cors());
app.use(express.json());

// LRU cache with TTL (ms)
const cache = new LRU({
  max: CACHE_MAX,
  ttl: CACHE_TTL_SECONDS * 1000,
  updateAgeOnGet: true
});

// Utility: US EPA PM2.5 -> AQI (piecewise linear using breakpoints)
function pm25ToAqi(pm25) {
  // breakpoints for PM2.5 (µg/m³)
  const bp = [
    { cLo: 0.0,  cHi: 12.0,   aLo: 0,   aHi: 50 },
    { cLo: 12.1, cHi: 35.4,   aLo: 51,  aHi: 100 },
    { cLo: 35.5, cHi: 55.4,   aLo: 101, aHi: 150 },
    { cLo: 55.5, cHi: 150.4,  aLo: 151, aHi: 200 },
    { cLo: 150.5,cHi: 250.4,  aLo: 201, aHi: 300 },
    { cLo: 250.5,cHi: 350.4,  aLo: 301, aHi: 400 },
    { cLo: 350.5,cHi: 500.4,  aLo: 401, aHi: 500 }
  ];
  for (const b of bp) {
    if (pm25 >= b.cLo && pm25 <= b.cHi) {
      const aqi = Math.round(((b.aHi - b.aLo)/(b.cHi - b.cLo)) * (pm25 - b.cLo) + b.aLo);
      return aqi;
    }
  }
  return null;
}

function aqiCategory(aqi) {
  if (aqi == null) return { level: 'Unknown', color: '#999' };
  if (aqi <= 50) return { level: 'Good', color: '#009966' };
  if (aqi <= 100) return { level: 'Moderate', color: '#ffde33' };
  if (aqi <= 150) return { level: 'Unhealthy for Sensitive', color: '#ff9933' };
  if (aqi <= 200) return { level: 'Unhealthy', color: '#cc0033' };
  if (aqi <= 300) return { level: 'Very Unhealthy', color: '#660099' };
  return { level: 'Hazardous', color: '#7e0023' };
}

// Helper to fetch from OpenAQ
async function fetchOpenAQByCity(city) {
  // Use OpenAQ's /v2/latest endpoint for city measurements (no token)
  // Docs: https://docs.openaq.org/
  const url = `https://api.openaq.org/v2/latest`;
  const params = {
    city: city,
    limit: 100,
    sort: 'desc',
    order_by: 'lastUpdated'
  };
  const res = await axios.get(url, { params, timeout: 8000 });
  return res.data;
}

// Helper to fetch from AQICN (optional)
async function fetchAQICNByCity(city) {
  if (!AQICN_TOKEN) throw new Error('AQICN token not available');
  // AQICN has a search API for city: /search/?keyword={city}
  // and also feed for nearest city: /feed/{city}/?token=...
  // We'll try feed by city name:
  const url = `https://api.waqi.info/feed/${encodeURIComponent(city)}/?token=${AQICN_TOKEN}`;
  const res = await axios.get(url, { timeout: 8000 });
  return res.data;
}

// normalize OpenAQ response into unified shape
function normalizeOpenAQ(data) {
  // We pick the most recent location from results
  if (!data || !data.results || data.results.length === 0) return null;
  const loc = data.results[0];
  const measurements = {};
  for (const m of loc.measurements || []) {
    measurements[m.parameter] = {
      value: m.value,
      unit: m.unit,
      lastUpdated: m.lastUpdated
    };
  }
  const pm25 = measurements['pm25'] ? measurements['pm25'].value : null;
  const aqi = pm25 != null ? pm25ToAqi(pm25) : null;

  return {
    provider: 'OpenAQ',
    city: loc.city || null,
    location: loc.location || null,
    coordinates: loc.coordinates || null,
    aqi: aqi,
    pm25: pm25,
    measurements,
    fetchedAt: new Date().toISOString()
  };
}

// normalize AQICN response
function normalizeAQICN(data) {
  if (!data || data.status !== 'ok' || !data.data) return null;
  const d = data.data;
  const iaqi = {};
  if (d.iaqi) {
    for (const k of Object.keys(d.iaqi)) {
      iaqi[k] = d.iaqi[k].v;
    }
  }
  return {
    provider: 'AQICN',
    city: d.city && d.city.name ? d.city.name : null,
    location: d.city && d.city.geo ? { lat: d.city.geo[0], lon: d.city.geo[1] } : null,
    aqi: d.aqi != null ? (isNaN(Number(d.aqi)) ? null : Number(d.aqi)) : null,
    iaqi,
    fetchedAt: new Date().toISOString(),
    raw: d
  };
}

// Single endpoint: GET /api/search?city=...
app.get('/api/search', async (req, res) => {
  try {
    const city = (req.query.city || '').trim();
    if (!city) return res.status(400).json({ error: 'city query parameter is required' });

    const cacheKey = `search:${city.toLowerCase()}`;
    if (cache.has(cacheKey)) {
      const cached = cache.get(cacheKey);
      return res.json({ cached: true, data: cached });
    }

    // Priority: AQICN (if token) -> OpenAQ
    let result = null;
    if (AQICN_TOKEN) {
      try {
        const raw = await fetchAQICNByCity(city);
        result = normalizeAQICN(raw);
      } catch (err) {
        // Log and fallback to OpenAQ
        console.warn('AQICN fetch failed:', err.message || err);
      }
    }
    if (!result) {
      const raw = await fetchOpenAQByCity(city);
      result = normalizeOpenAQ(raw);
    }

    if (!result) return res.status(404).json({ error: 'No data found for city' });

    // Save to cache
    cache.set(cacheKey, result);

    res.json({ cached: false, data: result });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'internal_server_error', message: err.message });
  }
});

// A small health-check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', ts: new Date().toISOString(), cacheEntries: cache.size });
});

app.listen(PORT, () => {
  console.log(`AQI search server running on http://localhost:${PORT}`);
});
