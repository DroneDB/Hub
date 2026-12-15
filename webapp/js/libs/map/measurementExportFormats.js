// @ts-check
import { EXPORT_CSV_ICON, EXPORT_DXF_ICON, EXPORT_GEOJSON_ICON, EXPORT_KML_ICON } from '@/libs/glyphs';

/**
 * The formats the measurements of the map are exported in, in the order the menus list them (the toolbar of the map and the
 * selection bar of the measurement list). `key` is what a menu tells its host.
 * @type {{ key: 'geojson'|'csv'|'kml'|'dxf', label: string, icon: string }[]}
 */
export const MEASUREMENT_EXPORT_FORMATS = [
    { key: 'geojson', label: 'GeoJSON', icon: EXPORT_GEOJSON_ICON },
    { key: 'csv', label: 'CSV', icon: EXPORT_CSV_ICON },
    { key: 'kml', label: 'KML', icon: EXPORT_KML_ICON },
    { key: 'dxf', label: 'DXF', icon: EXPORT_DXF_ICON }
];
