/**
 * The worker of the drawing viewer: dxf-viewer reads the DXF and builds the geometry here, so the page keeps answering
 * while a large drawing loads. The library asks for a script that does this and nothing else.
 */
import { DxfViewer } from 'dxf-viewer';

DxfViewer.SetupWorker();
