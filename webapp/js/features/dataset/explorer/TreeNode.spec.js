/**
 * A node of the dataset tree works out its id, whether it is a folder and whether it is empty without a `computed`
 * option. Vue defines each computed option as a getter on the render context of the instance; V8 kept the getter of one
 * node's context in the shape that the contexts made after it share, so one closed dataset page (its file tree and file
 * grid, about 750 DOM nodes and 380 listeners) stayed reachable for the life of the page after the viewers opened from
 * it closed. What the tree reads of a node (domId, isExpandable) and what the node shows stay the same.
 */
import { describe, it, expect } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import ddb from 'ddb';
import TreeNode from './TreeNode.vue';

const FILE = ddb.entry.type.GENERIC;
const DIR = ddb.entry.type.DIRECTORY;

const nodeData = (path, type) => ({ path: `ddb://host/org/ds/${path}`, label: path, selected: false, entry: { path, type } });
const mountNode = (path, type, children = []) => mount(TreeNode, {
    props: { node: nodeData(path, type), getChildren: async () => children, canWrite: true },
    global: { provide: { treeRegistry: null } }
});

describe('TreeNode', () => {
    it('has no computed option, which would put a getter of each node on its render context', () => {
        expect(TreeNode.computed).toBeUndefined();
    });

    it('names its entry for the aria-activedescendant of the tree, as the tree reads it', () => {
        const wrapper = mountNode('a.jpg', FILE);
        const id = `tree-node-${wrapper.vm.$.uid}`;
        expect(wrapper.vm.domId).toBe(id);
        expect(wrapper.find('.entry').attributes('id')).toBe(id);
        wrapper.unmount();
    });

    it('says whether it is a folder, and follows its entry', async () => {
        const file = mountNode('a.jpg', FILE);
        expect(file.vm.isExpandable).toBe(false);
        expect(file.find('.icon.nonexistent').exists()).toBe(true);
        await file.setProps({ node: nodeData('folder', DIR) });
        expect(file.vm.isExpandable).toBe(true);
        file.unmount();
    });

    it('shows the caret of a folder until it is read and found empty, then the mark of an empty folder', async () => {
        const wrapper = mountNode('empty', DIR);
        expect(wrapper.find('.fa-caret-right').exists()).toBe(true);
        expect(wrapper.find('.icon.nonexistent').exists()).toBe(false);
        await wrapper.vm.expand();
        await flushPromises();
        expect(wrapper.find('.fa-caret-down').exists()).toBe(false);
        expect(wrapper.find('.icon.nonexistent').exists()).toBe(true);
        wrapper.unmount();
    });

    it('keeps the open caret of a folder that has children', async () => {
        const wrapper = mountNode('full', DIR, [nodeData('full/a.jpg', FILE)]);
        await wrapper.vm.expand();
        await flushPromises();
        // Its own row; the row of its file has the mark of an entry without children
        const own = wrapper.find('.entry');
        expect(own.find('.fa-caret-down').exists()).toBe(true);
        expect(own.element.querySelector(':scope > .icon.nonexistent')).toBeNull();
        expect(wrapper.findAll('.entry')).toHaveLength(2);
        wrapper.unmount();
    });
});
