import { Router } from 'express';
import { getDb } from '../db.js';
const router = Router();
router.get('/distance', (req, res) => {
  const { points } = req.query as { points?: string };
  if (!points) return res.status(400).json({ success: false, error: 'points required' });
  const pts = JSON.parse(points) as { lat: number; lng: number }[];
  // Use Haversine formula
  function haversine(a: {lat:number,lng:number}, b: {lat:number,lng:number}) {
    const R = 6371;
    const dLat = (b.lat - a.lat) * Math.PI / 180;
    const dLon = (b.lng - a.lng) * Math.PI / 180;
    const x = Math.sin(dLat/2)**2 + Math.cos(a.lat*Math.PI/180)*Math.cos(b.lat*Math.PI/180)*Math.sin(dLon/2)**2;
    return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1-x));
  }
  const legs = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const d = haversine(pts[i], pts[i+1]);
    legs.push({ from: i, to: i+1, distance_km: Math.round(d * 10) / 10, driving_min: Math.round(d / 40 * 60) });
  }
  const total_km = legs.reduce((s, l) => s + l.distance_km, 0);
  res.json({ success: true, data: { total_km: Math.round(total_km * 10) / 10, legs } });
});
export default router;
