<template>
    <ConfirmDialog v-bind="question" @close="$emit('close', $event)" />
</template>

<script>
/**
 * The confirmation of Delete saved, the same on the 2D map and in the 3D viewer: the view's
 * measurements leave the file and the view (the other view's measurements in the file stay).
 * With `unplaced` it asks about that many saved measurements, the ones the view cannot show: only those go.
 */
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import { confirmDialogProps } from '@/libs/deleteConfirmation';

export default {
    components: { ConfirmDialog },
    props: {
        unplaced: { type: Number, default: 0 }
    },
    emits: ['close'],
    setup(props) {
        return {
            question: confirmDialogProps(props.unplaced ? {
                kind: 'measurements not shown',
                description: `the ${props.unplaced === 1 ? 'saved measurement' : `${props.unplaced} saved measurements`} that cannot be shown here`,
                summary: 'All the other measurements stay, and you can save again.'
            } : {
                kind: 'saved measurements',
                description: 'the saved measurements of this view: they leave the file and the view'
            })
        };
    }
};
</script>
