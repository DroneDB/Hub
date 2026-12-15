// @ts-check
/**
 * The limits of a map view, in a module of their own: the file menu (Compare in Map) and the help of the views need
 * only these, not the state code. `viewState` re-exports them.
 */

// What a view holds; the side-by-side split takes fewer (more bands than that are too narrow to compare)
export const MAX_LAYERS = 12;
export const MAX_SPLIT_LAYERS = 6;
