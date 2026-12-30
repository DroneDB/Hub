<template>
    <div class="make-unlisted">
        <p class="mb-2">
            <slot>
                This dataset is Private: only its members can open these links. To share them with anyone,
                make the dataset Unlisted.
            </slot>
        </p>
        <Button icon="fa-solid fa-unlock" label="Make the dataset Unlisted..." :severity="severity" @click="$emit('makeUnlisted')" />
    </div>
</template>

<script>
import Button from 'primevue/button';

// What the Share window shows for a Private dataset: its links work only for members, and
// sharing them changes the visibility of the whole dataset (the window asks first). The text says
// what the other choices of the window are, when it has some
export default {
    name: 'MakeUnlistedPrompt',
    components: { Button },
    props: {
        // The severity of the button: secondary where the window offers something before it
        severity: { type: String, default: 'primary' }
    },
    emits: ['makeUnlisted']
};
</script>
