/**
 * The address a share link gives for each kind of item.
 */
import { describe, it, expect } from 'vitest';
import ddb from 'ddb';
import { b64encode } from '@/libs/base64';
import { fileShareItem, mapShareItem, reportShareItem, shareAddressOf, viewShareItem } from './shareItems';

const T = ddb.entry.type;
const dataset = { org: 'acme', ds: 'site' };
const address = item => shareAddressOf('tok', item).slice(window.location.origin.length);
const viewer = (path, view) => `/s/tok/view/${encodeURIComponent(b64encode(path))}/${view}`;

describe('the address of a share link', () => {
    it.each([
        ['an orthophoto opens in its viewer', { path: 'flights/ortho.tif', type: T.GEORASTER }, viewer('flights/ortho.tif', 'map')],
        ['a point cloud opens in its viewer', { path: 'cloud.laz', type: T.POINTCLOUD }, viewer('cloud.laz', 'pointcloud')],
        ['a photo has no page: its folder, the file selected', { path: 'images/a b.jpg', type: T.GEOIMAGE }, '/s/tok/files/images?select=a%20b.jpg'],
        ['a video at the root', { path: 'flight.mp4', type: T.VIDEO }, '/s/tok?select=flight.mp4'],
        ['a PDF', { path: 'docs/report.pdf', type: T.GENERIC }, '/s/tok/files/docs?select=report.pdf'],
        ['a folder', { path: 'survey/2027', type: T.DIRECTORY }, '/s/tok/files/survey/2027'],
        ['the root of the dataset', { path: 'ddb://h/acme/site', type: T.DRONEDB }, '/s/tok']
    ])('%s', (_, entry, expected) => {
        expect(address(fileShareItem(dataset, entry))).toBe(expected);
    });

    it('opens a saved view, a report, and the file the map links to', () => {
        expect(address(viewShareItem(dataset, { uid: 'v_1', name: 'North' }))).toBe('/s/tok/views/v_1');
        expect(address(reportShareItem(dataset, { uid: 'r_1', name: 'Week 3' }))).toBe('/s/tok/reports/r_1');
        expect(mapShareItem(dataset, { uid: 'v_1' }, 'North')).toEqual(viewShareItem(dataset, { uid: 'v_1', name: 'North' }));
        // The page the user sees, also for a file that does not open on the map by default
        expect(address(mapShareItem(dataset, { path: 'images/a.jpg' }))).toBe(viewer('images/a.jpg', 'map'));
    });

    it('is the address of the dataset when there is no item', () => {
        expect(address(null)).toBe('/s/tok');
    });
});
