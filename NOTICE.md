# Notice

Copyright © 2020–2026 Digipa S.R.L.

DroneDB Hub is licensed under the DroneDB Source-Available License 1.1 ([LICENSE.md](LICENSE.md)). Uses that the licence does not permit need a commercial licence: see [COMMERCIAL.md](COMMERCIAL.md).

## Earlier releases

Releases before 3.0.0 were published under earlier licence terms. Those terms still apply to those releases. Releases before 3.0.0 get no further fixes, including security fixes.

## Third-party components

The licence covers only the work of Digipa S.R.L. Each component below keeps its own licence. Nothing in the DroneDB Source-Available License or in a commercial licence agreement limits the rights that these licences give you.

| Component | Licence |
| --- | --- |
| Potree and its libraries | BSD-2-Clause and the licences in `potree/libs` |
| bm3d-viewer (3D model viewer) | MIT |
| WebSfM (photogrammetry in the browser, served at `/websfm/`; see below) | MIT |
| Nexus web viewer (models built before bm3d) | MIT |
| Photo Sphere Viewer (panorama viewer) | MIT |
| uevent (event library of Photo Sphere Viewer) | MIT |
| DOMPurify | MPL-2.0 or Apache-2.0 |
| Font Awesome Free | CC-BY-4.0, OFL-1.1 and MIT |
| Inter font | OFL-1.1 |
| Noto Sans Regular font (text of the drawing viewer, served from the Hub) | OFL-1.1 |
| dxf-viewer 1.0.51 (drawing viewer; used unmodified, source at github.com/vagran/dxf-viewer) | MPL-2.0 |
| three.js 0.186 (the copy dxf-viewer needs; the Hub's own three.js is another version) | MIT |
| opentype.js (reads the font in dxf-viewer), with tiny-inflate and string.prototype.codepointat | MIT |
| earcut (fills the polygons of a drawing) | ISC |
| loglevel (dxf-viewer) | MIT |
| Roboto font (embedded in the PDF of a report, from pdfmake) | Apache-2.0 |
| Other npm packages | MIT, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, BlueOak-1.0.0, Zlib, Python-2.0, CC0-1.0 |

### WebSfM

[WebSfM](https://github.com/fdahle/websfm), Copyright (c) 2026 Felix Dahle, under the MIT licence. The Hub serves a build of a fork of it. The notices and licence texts of the components that the build contains are in `/websfm/THIRD_PARTY_NOTICES.txt`; the folder `/websfm/licenses/` has separate licence files for some of them.

## Trademarks

DroneDB is a trademark of Digipa S.R.L. (U.S. registration 6368406). Neither the licence nor this notice grants any right to use it.
