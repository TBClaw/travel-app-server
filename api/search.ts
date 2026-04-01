import { Router } from 'express';
import { getDb } from '../db.js';

const router = Router();

// GET /api/search/cities?q=杭州&season=summer
router.get('/cities', (req, res) => {
  const { q, season, type } = req.query as Record<string, string>;
  const db = getDb();

  let sql = 'SELECT * FROM cities WHERE 1=1';
  const params: any[] = [];

  if (q) {
    sql += ' AND (name LIKE ? OR name_en LIKE ? OR province LIKE ? OR tags LIKE ?)';
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  if (season && season !== 'all') {
    const seasonMap: Record<string, string> = {
      spring: '春', summer: '夏', autumn: '秋', winter: '冬',
    };
    const kw = seasonMap[season];
    if (kw) {
      sql += ' AND (best_season LIKE ? OR best_season LIKE ? OR best_season LIKE ?)';
      params.push(`%${kw}%`, `%四季%`, `%全年%`);
    }
  }

  sql += ' ORDER BY tourist_score DESC LIMIT 20';
  const cities = db.prepare(sql).all(...params);

  // Parse tags JSON
  const result = cities.map((c: any) => ({
    ...c,
    tags: JSON.parse(c.tags || '[]'),
  }));

  res.json({ success: true, data: result });
});

// GET /api/search/attractions?city_id=1&q=西湖&category=景区
router.get('/attractions', (req, res) => {
  const { city_id, q, category } = req.query as Record<string, string>;
  const db = getDb();

  let sql = 'SELECT * FROM attractions WHERE 1=1';
  const params: any[] = [];

  if (city_id) {
    sql += ' AND city_id = ?';
    params.push(Number(city_id));
  }
  if (q) {
    sql += ' AND (name LIKE ? OR highlight LIKE ? OR tags LIKE ?)';
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  if (category && category !== 'all') {
    sql += ' AND category = ?';
    params.push(category);
  }

  sql += ' ORDER BY avg_rating DESC LIMIT 50';
  const attractions = db.prepare(sql).all(...params);

  const result = attractions.map((a: any) => ({
    ...a,
    tags: JSON.parse(a.tags || '[]'),
  }));

  res.json({ success: true, data: result });
});

// GET /api/cities/:id
router.get('/cities/:id', (req, res) => {
  const db = getDb();
  const city = db.prepare('SELECT * FROM cities WHERE id = ?').get(req.params.id) as any;
  if (!city) {
    return res.status(404).json({ success: false, error: 'City not found' });
  }
  const attractions = db.prepare(
    'SELECT * FROM attractions WHERE city_id = ? ORDER BY avg_rating DESC LIMIT 30'
  ).all(city.id);
  res.json({
    success: true,
    data: { ...city, tags: JSON.parse(city.tags || '[]'), attractions: attractions.map((a: any) => ({ ...a, tags: JSON.parse(a.tags || '[]') })) },
  });
});

// GET /api/attractions/:id
router.get('/attractions/:id', (req, res) => {
  const db = getDb();
  const attraction = db.prepare('SELECT * FROM attractions WHERE id = ?').get(req.params.id) as any;
  if (!attraction) {
    return res.status(404).json({ success: false, error: 'Attraction not found' });
  }
  const city = db.prepare('SELECT * FROM cities WHERE id = ?').get(attraction.city_id) as any;
  res.json({
    success: true,
    data: { ...attraction, tags: JSON.parse(attraction.tags || '[]'), city },
  });
});

// GET /api/attractions/nearby?lat=30.2&lng=120.1&radius=20
router.get('/attractions/nearby', (req, res) => {
  const { lat, lng, radius = '20', city_id } = req.query as Record<string, string>;
  const db = getDb();

  let sql = `SELECT *,
    (6371 * acos(cos(radians(?)) * cos(radians(lat)) * cos(radians(lng) - radians(?)) + sin(radians(?)) * sin(radians(lat)))) AS distance
    FROM attractions WHERE 1=1`;
  const params: any[] = [lat, lng, lat];

  if (city_id) {
    sql += ' AND city_id = ?';
    params.push(Number(city_id));
  }

  sql += ` HAVING distance < ? ORDER BY distance ASC LIMIT 20`;
  params.push(Number(radius));

  const attractions = db.prepare(sql).all(...params);
  res.json({
    success: true,
    data: attractions.map((a: any) => ({ ...a, tags: JSON.parse(a.tags || '[]') })),
  });
});

export default router;
