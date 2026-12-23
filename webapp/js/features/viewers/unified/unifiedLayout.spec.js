import { describe, it, expect } from 'vitest';
import { readSource, ruleOf, mediaBlock } from '@/specs/cssSource';

// The overlays of the 3D viewer are CSS: the rules are read from the source
const scss = readSource(__dirname, './UnifiedViewer.scss');
const phone = mediaBlock(scss, 'max-width: 575.98px');

describe('the row of the title and the tools of the 3D viewer', () => {
    it('stops before the Layers panel, which is narrower on a phone', () => {
        expect(ruleOf(scss, '#unified-viewer:has(.layer-panel)')).toMatch(
            /--viewer-row-room-right:\s*calc\(var\(--unified-layers-width\) \+ 2 \* var\(--ddb-spacing-md\)\)/);
        expect(ruleOf(scss, '#unified-viewer .layer-panel')).toMatch(/max-width:\s*var\(--unified-layers-width\)/);
        expect(ruleOf(phone, '#unified-viewer')).toMatch(/--unified-layers-width:\s*10rem/);
    });

    it('holds the local coordinates badge in its flow: centred in what the tools leave, at the left edge on a phone', () => {
        const badge = ruleOf(scss, '#unified-viewer .local-coords-badge');
        expect(badge).toMatch(/margin:\s*0 auto/);
        expect(badge).not.toMatch(/position:/);
        expect(ruleOf(phone, '#unified-viewer .local-coords-badge')).toMatch(/margin:\s*0;/);
    });
});
