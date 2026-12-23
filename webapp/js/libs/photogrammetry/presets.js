// @ts-check
// Curated processing profiles based on standard OpenDroneMap presets.
export const ODM_PRESETS = [
    {
        id: 'default',
        label: 'Default - Orthophoto + DSM',
        description: 'Standard processing: high-quality orthophoto and Digital Surface Model.',
        options: [{ name: 'auto-boundary', value: true }, { name: 'dsm', value: true }]
    },
    {
        id: 'fast',
        label: 'Fast Orthophoto',
        description: 'Quick orthophoto only. Faster processing, lower quality. No 3D products generated.',
        options: [{ name: 'auto-boundary', value: true }, { name: 'fast-orthophoto', value: true }]
    },
    {
        id: 'high-res',
        label: 'High Resolution (1 cm/px)',
        description: 'Maximum resolution orthophoto and DSM at 1 cm/pixel. Significantly slower processing.',
        options: [{ name: 'auto-boundary', value: true }, { name: 'dsm', value: true }, { name: 'dem-resolution', value: '1.0' }, { name: 'orthophoto-resolution', value: '1.0' }]
    },
    {
        id: '3d-model',
        label: '3D Model (mesh)',
        description: 'High-quality 3D mesh model with dense point cloud. Best for structures and buildings.',
        options: [{ name: 'auto-boundary', value: true }, { name: 'use-3dmesh', value: true }, { name: 'pc-quality', value: 'high' }, { name: 'mesh-octree-depth', value: '12' }, { name: 'mesh-size', value: '300000' }]
    },
    {
        id: 'dsm-dtm',
        label: 'DSM + DTM (terrain)',
        description: 'Digital Surface Model and Digital Terrain Model. For topographic analysis and volume calculations.',
        options: [{ name: 'auto-boundary', value: true }, { name: 'dsm', value: true }, { name: 'dtm', value: true }]
    },
    {
        id: 'volume',
        label: 'Volume Analysis',
        description: 'High-quality DSM with dense point cloud. Optimized for stockpile volume measurements.',
        options: [{ name: 'auto-boundary', value: true }, { name: 'dsm', value: true }, { name: 'dem-resolution', value: '2' }, { name: 'pc-quality', value: 'high' }]
    },
    {
        id: 'multispectral',
        label: 'Multispectral',
        description: 'For multispectral cameras. Applies radiometric calibration and generates DSM.',
        options: [{ name: 'auto-boundary', value: true }, { name: 'radiometric-calibration', value: 'camera' }, { name: 'dsm', value: true }]
    },
    {
        id: 'buildings',
        label: 'Buildings',
        description: 'Dense point cloud and a more detailed mesh. For flights over buildings.',
        options: [{ name: 'auto-boundary', value: true }, { name: 'mesh-size', value: '300000' }, { name: 'feature-quality', value: 'high' }, { name: 'pc-quality', value: 'high' }]
    },
    {
        id: 'forest',
        label: 'Forest',
        description: 'More features per image, to match trees and dense vegetation. The orthophoto is made from the 3D mesh.',
        options: [{ name: 'auto-boundary', value: true }, { name: 'min-num-features', value: '18000' }, { name: 'use-3dmesh', value: true }, { name: 'feature-quality', value: 'medium' }]
    },
    {
        id: 'field',
        label: 'Field',
        description: 'Quick orthophoto of flat land, such as crops. Matches each image only with its nearest ones. No 3D products generated.',
        options: [{ name: 'fast-orthophoto', value: true }, { name: 'matcher-neighbors', value: '4' }]
    },
    {
        id: 'custom',
        label: 'Custom (JSON array)',
        description: 'Manually specify processing options as a JSON array for advanced control.',
        options: []
    }
];
