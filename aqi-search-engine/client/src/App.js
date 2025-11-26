import React, { useState } from 'react';
function Badge({ aqi }) {
  const getCat = (aq) => {
    if (aq == null) return { text: 'Unknown', color: '#999' };
    if (aq <= 50) return { text: 'Good', color: '#009966' };
    if (aq <= 100) return { text: 'Moderate, Air purifyer is reccomended', color: '#ffde33' };
    if (aq <= 150) return { text: 'Unhealthy for Sensitive, Air purifyer is reccomended', color: '#ff9933' };
    if (aq <= 200) return { text: 'Unhealthy, Air purifyer is must', color: '#cc0033' };
    if (aq <= 300) return { text: 'Very Unhealthy, Air purifyer is must', color: '#660099' };
    return { text: 'Hazardous', color: '#7e0023' };
  };
  const cat = getCat(aqi);
  return (
    <div style={{
      background: cat.color, color: '#fff', padding: '8px 12px',
      borderRadius: 10, display:'inline-block', minWidth:140, textAlign:'center'
    }}>
      <div style={{fontSize:20, fontWeight:700}}>{aqi ?? '—'}</div>
      <div style={{fontSize:12}}>{cat.text}</div>
    </div>
  );
}

export default function App() {
  const [city, setCity] = useState('');
  const [loading, setLoading] = useState(false);
  const [resp, setResp] = useState(null);
  const [err, setErr] = useState('');

  async function searchCity(e) {
    e && e.preventDefault();
    setErr('');
    setResp(null);
    const q = city.trim();
    if (!q) { setErr('Type a city name'); return; }
    setLoading(true);
    try {
      const r = await fetch(`http://localhost:5678/api/search?city=${encodeURIComponent(q)}`);
      const j = await r.json();
      if (!r.ok) {
        setErr(j.error || j.message || 'No data');
      } else {
        setResp(j.data || j);
      }
    } catch (err) {
      setErr(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="page" >
      <header className="header">
        <h1>Air Quality Check</h1>
        <p className="subtitle">Type your city name and search </p>
      </header>

      <main className="card">
        <form onSubmit={searchCity} className="searchRow">
          <input
            placeholder="e.g. Delhi, Los Angeles, Beijing"
            value={city}
            onChange={(e)=>setCity(e.target.value)}
            className="input"
          />
          <button type="submit" className="btn">{loading ? 'Searching...' : 'Search'}</button>
        </form>

        {err && <div className="error">{err}</div>}

        {resp && (
          <div className="result">
            <div className="row">
              <div>
                <h2>{resp.city ?? resp.location ?? 'Unknown location'}</h2>
                <div className="meta">Provider: {resp.provider} • fetched: {new Date(resp.fetchedAt).toLocaleString()}</div>
              </div>
              <div style={{alignSelf:'center'}}>
                <Badge aqi={resp.aqi} />
              </div>
            </div>

            <div className="section">
              <h3>Pollutants</h3>
              <div className="grid">
                {resp.measurements ? Object.entries(resp.measurements).map(([k,v])=>(
                  <div key={k} className="pbox">
                    <div className="pname">{k.toUpperCase()}</div>
                    <div className="pval">{v.value} {v.unit}</div>
                    <div className="pdate">Updated: {new Date(v.lastUpdated).toLocaleString()}</div>
                  </div>
                )) : resp.iaqi ? Object.entries(resp.iaqi).map(([k,v])=>(
                  <div key={k} className="pbox">
                    <div className="pname">{k.toUpperCase()}</div>
                    <div className="pval">{v}</div>
                  </div>
                )) : <div>No pollutant breakdown available</div>}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
