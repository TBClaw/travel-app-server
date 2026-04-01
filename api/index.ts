import type { VercelRequest, VercelResponse } from '@vercel/node';
import express, { Router, Request, Response } from 'express';
import cors from 'cors';

// ── Data loading (in-memory for serverless) ──────────────────────────────────
import fs from 'fs';
import path from 'path';

const __dirname = path.resolve();

interface City {
  id: number; name: string; name_en?: string; country: string; province: string;
  lat: number; lng: number; summary: string; best_season: string;
  tags: string[]; population?: number; tourist_score?: number;
}
interface Attraction {
  id: number; city_id: number; name: string; lat: number; lng: number;
  category: string; tags: string[]; highlight: string; description: string;
  opening_hours: string; ticket_info: string; recommended_duration: string;
  avg_rating: number; photo_url?: string;
}

let _cities: City[] = [];
let _attractions: Attraction[] = [];

function loadData() {
  if (_cities.length > 0) return;
  try {
    _cities = JSON.parse(fs.readFileSync(path.join(__dirname, 'cities.json'), 'utf-8'));
    _attractions = JSON.parse(fs.readFileSync(path.join(__dirname, 'attractions.json'), 'utf-8'));
    console.log(`[Data] Loaded ${_cities.length} cities, ${_attractions.length} attractions`);
  } catch (e) {
    console.error('[Data] Failed to load:', e);
  }
}

// ── Express app ───────────────────────────────────────────────────────────────
const app = express();
app.use(cors());
app.use(express.json());

// GET /api/search/cities
app.get('/api/search/cities', (req: Request, res: Response) => {
  loadData();
  const { q, season } = req.query as Record<string, string>;
  let results = [..._cities];
  if (q) {
    const lq = q.toLowerCase();
    results = results.filter(c =>
      c.name.toLowerCase().includes(lq) ||
      (c.name_en || '').toLowerCase().includes(lq) ||
      (c.province || '').toLowerCase().includes(lq) ||
      (c.tags || []).some((t: string) => t.toLowerCase().includes(lq))
    );
  }
  if (season && season !== 'all') {
    const kw: Record<string, string[]> = {
      spring: ['春', '全年'], summer: ['夏', '全年'],
      autumn: ['秋', '全年'], winter: ['冬', '全年'],
    };
    const ks = kw[season] || [];
    results = results.filter(c => ks.some(k => (c.best_season || '').includes(k)));
  }
  res.json({ success: true, data: results.slice(0, 20) });
});

// GET /api/search/attractions
app.get('/api/search/attractions', (req: Request, res: Response) => {
  loadData();
  const { city_id, q, category } = req.query as Record<string, string>;
  let results = [..._attractions];
  if (city_id) results = results.filter(a => a.city_id === Number(city_id));
  if (q) {
    const lq = q.toLowerCase();
    results = results.filter(a =>
      a.name.toLowerCase().includes(lq) ||
      (a.highlight || '').toLowerCase().includes(lq)
    );
  }
  if (category && category !== 'all') results = results.filter(a => a.category === category);
  res.json({ success: true, data: results.slice(0, 50) });
});

// GET /api/cities/:id
app.get('/api/cities/:id', (req: Request, res: Response) => {
  loadData();
  const city = _cities.find(c => c.id === Number(req.params.id));
  if (!city) return res.status(404).json({ success: false, error: 'Not found' });
  const cityAttrs = _attractions.filter(a => a.city_id === city.id);
  res.json({ success: true, data: { ...city, attractions: cityAttrs } });
});

// GET /api/attractions/nearby
app.get('/api/attractions/nearby', (req: Request, res: Response) => {
  loadData();
  const { lat, lng, radius = '50', city_id } = req.query as Record<string, string>;
  let pool = city_id ? _attractions.filter(a => a.city_id === Number(city_id)) : _attractions;
  const R = 6371;
  const toRad = (d: number) => d * Math.PI / 180;
  const lat1 = Number(lat), lng1 = Number(lng), r = Number(radius);
  const nearby = pool
    .map(a => {
      const dLat = toRad(a.lat - lat1), dLng = toRad(a.lng - lng1);
      const x = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(a.lat))*Math.sin(dLng/2)**2;
      return { ...a, distance: R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1-x)) };
    })
    .filter(a => a.distance <= r)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 20);
  res.json({ success: true, data: nearby });
});

// GET /api/map/distance
app.get('/api/map/distance', (req: Request, res: Response) => {
  const { points } = req.query as Record<string, string>;
  if (!points) return res.status(400).json({ success: false, error: 'points required' });
  let pts: { lat: number; lng: number }[];
  try { pts = JSON.parse(points); } catch { return res.status(400).json({ success: false, error: 'invalid points JSON' }); }
  const R = 6371;
  const toRad = (d: number) => d * Math.PI / 180;
  const legs = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i+1];
    const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
    const x = Math.sin(dLat/2)**2 + Math.cos(toRad(a.lat))*Math.cos(toRad(b.lat))*Math.sin(dLng/2)**2;
    const dist = R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1-x));
    legs.push({ from: i, to: i+1, distance_km: Math.round(dist * 10) / 10, driving_min: Math.round(dist / 40 * 60) });
  }
  const total_km = Math.round(legs.reduce((s, l) => s + l.distance_km, 0) * 10) / 10;
  res.json({ success: true, data: { total_km, legs } });
});

// POST /api/itinerary/generate
app.post('/api/itinerary/generate', (req: Request, res: Response) => {
  loadData();
  const { city_ids = [], days = 3, preferences = {} } = req.body as any;
  const cities = _cities.filter(c => city_ids.includes(c.id));
  if (cities.length === 0) return res.status(400).json({ success: false, error: 'city_ids required' });
  const daysPerCity = Math.max(1, Math.floor(days / cities.length));
  const generatedDays = [];
  let dayDate = new Date(); dayDate.setDate(dayDate.getDate() + 1);
  for (let d = 0; d < days; d++) {
    const cityIdx = Math.min(Math.floor(d / daysPerCity), cities.length - 1);
    const city = cities[cityIdx];
    const cityAttrs = _attractions.filter(a => a.city_id === city.id);
    const spots = cityAttrs.slice(0, Math.min(4, cityAttrs.length)).map((a, s) => {
      const h = 9 + s * 2;
      return {
        attraction_id: a.id, name: a.name, lat: a.lat, lng: a.lng,
        category: a.category, highlight: a.highlight,
        arrival_time: `${String(h).padStart(2,'0')}:00`,
        departure_time: `${String(h+1).padStart(2,'0')}:30`,
        transport_to_next: s < 3 ? '驾车 / 打车' : null,
        notes: a.highlight, order_index: s,
      };
    });
    const dObj = new Date(dayDate); dObj.setDate(dObj.getDate() + d);
    generatedDays.push({
      day_number: d+1, date: dObj.toISOString().split('T')[0],
      theme: `${city.name}深度游 · 第${d+1}天`,
      summary: `全天游览${city.name}核心景区，涵盖${spots.map((s: any) => s.name).slice(0,2).join('、')}等景点`,
      spots,
    });
  }
  const endDateObj = new Date(dayDate); endDateObj.setDate(endDateObj.getDate() + days - 1);
  res.json({
    success: true,
    data: {
      title: `${cities.map((c: City) => c.name).join('·')} ${days}日深度游`,
      description: `由AI生成的${days}日行程方案，覆盖${cities.length}座城市`,
      start_date: dayDate.toISOString().split('T')[0],
      end_date: endDateObj.toISOString().split('T')[0],
      days: generatedDays,
    },
  });
});

// POST /api/itinerary/save
const itineraryDb: any[] = [];
app.post('/api/itinerary/save', (req: Request, res: Response) => {
  const { title, description, start_date, end_date, total_budget, days } = req.body;
  const entry = { id: Date.now(), title, description, start_date, end_date, total_budget, status: 'draft', days: days || [], created_at: new Date().toISOString() };
  itineraryDb.push(entry);
  res.json({ success: true, data: { id: entry.id } });
});

// GET /api/itinerary/list
app.get('/api/itinerary/list', (_req: Request, res: Response) => {
  res.json({ success: true, data: itineraryDb });
});

// GET /api/itinerary/:id
app.get('/api/itinerary/:id', (req: Request, res: Response) => {
  const it = itineraryDb.find(i => i.id === Number(req.params.id));
  if (!it) return res.status(404).json({ success: false, error: 'Not found' });
  res.json({ success: true, data: it });
});

// Health
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ success: true, message: 'Travel API ready', timestamp: new Date().toISOString() });
});

// 404
app.use((_req: Request, res: Response) => {
  res.status(404).json({ success: false, error: 'Not found' });
});

// Export as Vercel serverless function
export default (req: VercelRequest, res: VercelResponse) => {
  app(req, res);
};
