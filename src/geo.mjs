import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const geojson = JSON.parse(fs.readFileSync(path.join(here, '..', 'public', 'data', 'wuhan-districts.json'), 'utf8'));

function inRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** 返回该坐标所在的武汉行政区名称；不在武汉范围内返回 null。 */
export function locatedDistrict(lat, lng) {
  const x = Number(lng), y = Number(lat);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  for (const feature of geojson.features) {
    const geom = feature.geometry;
    const polygons = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    for (const polygon of polygons) {
      if (!inRing(x, y, polygon[0])) continue;
      // 行政区多边形可能有飞地，但本数据的内环均为湖面/飞地空洞；简单按外环归属。
      return feature.properties.name;
    }
  }
  return null;
}

export const WUHAN_BOUNDS = (() => {
  let minLat = Infinity, minLng = Infinity, maxLat = -Infinity, maxLng = -Infinity;
  for (const feature of geojson.features) {
    const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    for (const polygon of polygons) for (const [lng, lat] of polygon[0]) {
      if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng; if (lng > maxLng) maxLng = lng;
    }
  }
  return { minLat, minLng, maxLat, maxLng };
})();

export const WUHAN_CENTER = { lat: 30.5928, lng: 114.3055 };
