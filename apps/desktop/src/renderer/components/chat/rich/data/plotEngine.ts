import { init, use, registerMap, getMap } from 'echarts/core';
import {
  BarChart,
  LineChart,
  LinesChart,
  PieChart,
  ScatterChart,
  RadarChart,
  TreemapChart,
  HeatmapChart,
  CustomChart,
} from 'echarts/charts';
import {
  GridComponent,
  DataZoomComponent,
  GeoComponent,
  TooltipComponent,
  LegendComponent,
  VisualMapComponent,
  RadarComponent,
} from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';

use([
  SVGRenderer,
  BarChart,
  LineChart,
  LinesChart,
  PieChart,
  ScatterChart,
  RadarChart,
  TreemapChart,
  HeatmapChart,
  CustomChart,
  GridComponent,
  GeoComponent,
  TooltipComponent,
  LegendComponent,
  VisualMapComponent,
  RadarComponent,
  DataZoomComponent,
]);
export { init };

// The atlas joins the two sides of the antimeridian. Split affected outer
// rings there so flat maps don't draw a band from one edge to the other.
function splitRing(polygon: number[][][]) {
  const [ring] = polygon;
  if (polygon.length !== 1 || !ring.some(([x], i) => i && Math.abs(x - ring[i - 1][0]) > 180))
    return [polygon];
  const west: number[][] = [],
    east: number[][] = [];
  for (const [x, y] of ring) {
    if (Math.abs(x) === 180) {
      west.push([-180, y]);
      east.push([180, y]);
    } else (x < 0 ? west : east).push([x, y]);
  }
  return [west, east].filter((half) => half.length >= 3).map((half) => [[...half, half[0]]]);
}

// Packaged Natural Earth geography. No tile server or implicit network traffic.
export async function registerWorld() {
  if (getMap('earth')) return;
  const [atlas, { feature }] = await Promise.all([
    import('world-atlas/countries-110m.json'),
    import('topojson-client'),
  ]);
  const topology = atlas.default as unknown as Parameters<typeof feature>[0];
  const geo = feature(topology, topology.objects.countries);
  if (geo.type === 'FeatureCollection') {
    for (const { geometry, properties } of geo.features) {
      if (geometry.type === 'MultiPolygon' && properties?.name !== 'Antarctica') {
        geometry.coordinates = geometry.coordinates.flatMap(splitRing);
      }
    }
  }
  registerMap('earth', JSON.stringify(geo));
}
