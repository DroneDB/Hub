import { describe, it, expect } from 'vitest';
import ddb from 'ddb';
import { createSelection, isListed, setTick, sourcePathsOf, tickStateOf, withDefaults, withOutput } from './sourceSelection';

const select = (sources, exclude = []) => withDefaults(createSelection(sources), exclude);
const lists = ({ paths, exclude }) => ({ paths, exclude });

describe('the source paths of a selection of the explorer', () => {
    const entry = (path, type = ddb.entry.type.GENERIC) => ({ entry: { path, type } });

    it('takes the dataset itself as its root, which holds everything else', () => {
        expect(sourcePathsOf([entry('ddb://h/o/d', ddb.entry.type.DRONEDB), entry('a.jpg')])).toEqual(['']);
    });

    it('drops what another selected folder holds, not what only starts with its name', () => {
        expect(sourcePathsOf([entry('img/a.jpg'), entry('img/raw/b.jpg'), entry('img-2'), entry('img', ddb.entry.type.DIRECTORY)])).toEqual(['img', 'img-2']);
    });
});

describe('ticks', () => {
    it('sends a child of an excluded folder ticked again, and nothing else of the folder', () => {
        const selection = setTick(select([''], ['out']), 'out/a.jpg', true);

        expect(lists(selection)).toEqual({ paths: ['', 'out/a.jpg'], exclude: ['out'] });
        expect(tickStateOf(selection, 'out')).toBe('partial');
        expect(tickStateOf(selection, 'out/a.jpg')).toBe('on');
        expect(tickStateOf(selection, 'out/b.jpg')).toBe('off');
    });

    it('forgets what was decided inside a folder that is ticked or unticked', () => {
        const selection = setTick(setTick(select([''], ['out/x']), 'out/a.jpg', false), 'out', true);
        expect(lists(selection)).toEqual({ paths: [''], exclude: [] });

        expect(lists(setTick(selection, 'out', false))).toEqual({ paths: [''], exclude: ['out'] });
    });

    it('takes a selected item out of the paths, never into both lists, and back', () => {
        const off = setTick(select(['a.jpg', 'b.jpg']), 'a.jpg', false);
        expect(lists(off)).toEqual({ paths: ['b.jpg'], exclude: [] });

        expect(lists(setTick(off, 'a.jpg', true)).paths).toEqual(['b.jpg', 'a.jpg']);
    });

    it('follows what the engine leaves out, also a selected item', () => {
        const selection = select(['README.txt', 'images'], ['README.txt', 'images/textures']);

        expect(lists(selection)).toEqual({ paths: ['images'], exclude: ['images/textures'] });
        expect(tickStateOf(selection, 'README.txt')).toBe('off');
    });
});

describe('the output folder', () => {
    const exclude = (selection, folder) => withOutput(selection, folder).exclude;

    it('is left out when it is inside the source', () => {
        expect(exclude(select(['']), 'photogrammetry_output/')).toEqual(['photogrammetry_output']);
        expect(exclude(select(['survey']), 'survey/out')).toEqual(['survey/out']);
    });

    it('adds nothing when it is outside the source, or no folder of this dataset', () => {
        expect(exclude(select(['survey']), 'out')).toEqual([]);
        expect(exclude(select(['']), '')).toEqual([]);
    });

    it.each([
        ['is itself the source', select(['out']), []],
        ['has a selected item', select(['out/gcp.txt', 'images']), []],
        ['has something the user ticked', setTick(select([''], ['out']), 'out/a.jpg', true), ['out']],
        ['is in a folder the user ticked', setTick(setTick(select(['']), 'survey', false), 'survey', true), []]
    ])('is not left out when it %s', (name, selection, expected) => {
        const folder = name.includes('folder the user') ? 'survey/out' : 'out';
        expect(exclude(selection, folder)).toEqual(expected);
    });

    it.each([
        [true, 'itself', 'survey/out', 'included'],
        [true, 'in a folder that is not sent whole', 'survey', 'partial'],
        [false, 'in a folder that is sent whole', 'survey', 'included'],
        [false, 'beside a folder with a similar name', 'survey/o', 'partial']
    ])('is in the dataset (%s) when the list has it %s', (expected, name, path, state) => {
        expect(isListed('survey/out', [{ path, state }])).toBe(expected);
    });
});
